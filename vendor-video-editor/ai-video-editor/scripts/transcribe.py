"""Transcribe a video locally with Whisper (faster-whisper), with a timestamp for every word.

Usage:
  python transcribe.py VIDEO [--lang en|hi|es|fr|ja|auto|...] [--model NAME] [--work FOLDER]

There is no language list to remember: every one of the 99 languages Whisper knows works
(--lang accepts any ISO code or full name, e.g. "Spanish", "ja", "pt-BR"), and the default
"auto" detects the language from the audio itself.

Creates the project folder (default: next to the video, named <video name>_edit) with:
  transcript.json  every word with start/end seconds and an index
  transcript.txt   a readable version for planning cuts: phrases with word indices and pauses
  edit.json        project settings shared by the other scripts

Free and offline after the first run (the model downloads once, then stays cached).
Defaults: English uses 'small.en' on CPU (fast) and 'large-v3-turbo' on an NVIDIA GPU; every
other language uses 'large-v3-turbo' because smaller models only cover English reliably.
"""
import argparse
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import die, need, probe, run, save_state  # noqa: E402

# A prompt written with fillers nudges Whisper to keep "um", "uh" and restarts instead of cleaning
# them up, which is what the mistake finder needs. English and Hindi have their own; other
# languages simply run without one (Whisper is verbose-but-honest without a prompt too).
PROMPTS = {
    "en": "Umm, so, uh, today I'm, I'm going to show you, like, how this works. Hmm, okay, let me, let me start again.",
    "hi": "तो, अम्म, आज मैं आपको, मतलब, दिखाने वाला हूँ कि ये कैसे काम करता है। हम्म, ठीक है, चलो, फिर से शुरू करते हैं।",
    "es": "Eh, entonces, este, hoy te voy a, te voy a mostrar, o sea, cómo funciona esto. Mmm, vale, déjame, déjame empezar otra vez.",
    "fr": "Euh, donc, heu, aujourd'hui je vais, je vais vous montrer, genre, comment ça marche. Hmm, bon, laisse-moi, laisse-moi recommencer.",
    "pt": "Hã, então, é, hoje eu vou, vou te mostrar, tipo, como isso funciona. Hmm, tá, deixa eu, deixa eu começar de novo.",
    "de": "Ähm, also, äh, heute zeige ich dir, so, wie das funktioniert. Hmm, okay, lass mich, lass mich nochmal anfangen.",
    "id": "Eee, jadi, hmm, hari ini aku mau, mau nunjukin, gitu, cara kerjanya. Hmm, oke, biar aku, biar aku mulai lagi.",
    "ar": "أمم، يعني، اليوم سأ، سأوضح لكم، يعني، كيف يعمل هذا. همم، طيب، خلني، خلني أبدأ من جديد.",
}

# Whisper language names -> ISO codes (accepted by faster-whisper and returned by detection)
LANGS = {
    "english": "en", "spanish": "es", "french": "fr", "german": "de", "italian": "it", "portuguese": "pt",
    "dutch": "nl", "russian": "ru", "ukrainian": "uk", "polish": "pl", "czech": "cs", "slovak": "sk",
    "romanian": "ro", "hungarian": "hu", "bulgarian": "bg", "croatian": "hr", "serbian": "sr",
    "slovenian": "sl", "bosnian": "bs", "greek": "el", "turkish": "tr", "hebrew": "he", "arabic": "ar",
    "persian": "fa", "farsi": "fa", "urdu": "ur", "hindi": "hi", "bengali": "bn", "tamil": "ta",
    "telugu": "te", "marathi": "mr", "gujarati": "gu", "kannada": "kn", "malayalam": "ml",
    "punjabi": "pa", "nepali": "ne", "sinhala": "si", "thai": "th", "vietnamese": "vi", "indonesian": "id",
    "malay": "ms", "javanese": "jw", "sundanese": "su", "cebuano": "ceb", "tagalog": "tl", "filipino": "tl",
    "chinese": "zh", "mandarin": "zh", "cantonese": "yue", "japanese": "ja", "korean": "ko",
    "swahili": "sw", "amharic": "am", "somali": "so", "yoruba": "yo", "hausa": "ha", "igbo": "ig",
    "zulu": "zu", "afrikaans": "af", "kazakh": "kk", "uzbek": "uz", "mongolian": "mn", "armenian": "hy",
    "georgian": "ka", "azerbaijani": "az", "belarusian": "be", "lithuanian": "lt", "latvian": "lv",
    "estonian": "et", "finnish": "fi", "swedish": "sv", "norwegian": "no", "danish": "da", "icelandic": "is",
    "welsh": "cy", "irish": "ga", "maori": "mi", "haitian": "ht", "latin": "la", "esperanto": "eo",
    "khmer": "km", "lao": "lo", "myanmar": "my", "burmese": "my", "tibetan": "bo",
}

# scripts written without spaces: word timestamps still arrive as small tokens, that is fine,
# but counting characters is a better length guard when building caption cards
def normalize_lang(text):
    """'Spanish' -> 'es', 'pt-BR' -> 'pt', 'ja' -> 'ja', 'auto' -> None (let Whisper detect)."""
    if not text:
        return None
    t = str(text).strip().lower().replace("_", "-")
    if t in ("auto", "detect", "guess", ""):
        return None
    if "-" in t:
        t = t.split("-")[0]
    if t in LANGS:
        return LANGS[t]
    return t[:8]  # any ISO code Whisper knows, passed straight through


def has_cuda():
    try:
        import ctranslate2
        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        return False


def load_model(name, device):
    from faster_whisper import WhisperModel
    tries = []
    if device in ("auto", "cuda") and has_cuda():
        tries.append(("cuda", "float16"))
    if device in ("auto", "cpu") or not tries:
        tries.append(("cpu", "int8"))
    last = None
    for dev, ct in tries:
        try:
            m = WhisperModel(name, device=dev, compute_type=ct)
            return m, dev
        except Exception as e:  # e.g. CUDA present but cuDNN missing: fall back to CPU
            last = e
            print(f"could not load on {dev} ({e}); trying the next option", file=sys.stderr)
    die(f"could not load the Whisper model '{name}': {last}")


def phrase_lines(words, gap_mark=0.6):
    """Group words into phrases at pauses and sentence ends, for transcript.txt."""
    lines, cur = [], []

    def flush():
        if cur:
            a, b = cur[0], cur[-1]
            lines.append(f"[{a['s']:.2f}-{b['e']:.2f}] w{a['i']}-w{b['i']}: " + " ".join(w["w"] for w in cur))
            cur.clear()

    for k, w in enumerate(words):
        if cur:
            gap = w["s"] - cur[-1]["e"]
            if gap >= gap_mark:
                flush()
                lines.append(f"(pause {gap:.1f}s)")
            elif gap >= 0.3 or len(cur) >= 18 or cur[-1]["w"][-1:] in ".?!।":
                flush()
        cur.append(w)
    flush()
    return lines


def write_txt(path, words, duration, title, note="wN = word index (use these in edits.json)."):
    head = [f"# {title}",
            f"# {len(words)} words, video length {duration:.1f}s. Times are seconds. {note}",
            "# Words marked ~ were heard with low confidence.", ""]
    shown = [dict(w, w=(w["w"] + "~") if w.get("p", 1) < 0.45 else w["w"]) for w in words]
    open(path, "w", encoding="utf-8").write("\n".join(head + phrase_lines(shown)) + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video")
    ap.add_argument("--lang", default="auto", help="any language (ISO code or name), or auto to detect it")
    ap.add_argument("--model", help="Whisper model name, e.g. small.en, medium.en, large-v3-turbo")
    ap.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda"])
    ap.add_argument("--work", help="project folder (default: <video folder>/<video name>_edit)")
    a = ap.parse_args()
    need("ffmpeg")
    src = os.path.abspath(a.video)
    if not os.path.exists(src):
        die(f"video not found: {src}")
    info = probe(src)
    if not info["has_audio"]:
        die("this video has no audio track, so there is nothing to transcribe")
    work = os.path.abspath(a.work or os.path.join(os.path.dirname(src), os.path.splitext(os.path.basename(src))[0] + "_edit"))
    os.makedirs(work, exist_ok=True)
    wav = os.path.join(work, "audio16k.wav")
    run(["ffmpeg", "-v", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav])

    lang = normalize_lang(a.lang)
    cuda = has_cuda()
    # English-only models are fastest for English; every other language needs the multilingual model
    model = a.model or ("large-v3-turbo" if (lang not in (None, "en")) or cuda else "small.en")
    if lang is None and model.endswith(".en"):
        lang = "en"
    print(f"loading Whisper '{model}' ({'GPU' if cuda and a.device != 'cpu' else 'CPU'}). The first run downloads it once.", flush=True)
    m, dev = load_model(model, a.device)
    t0 = time.time()
    try:
        segs, tinfo = m.transcribe(
            wav, language=lang, word_timestamps=True, vad_filter=False,
            beam_size=5, condition_on_previous_text=False,
            initial_prompt=PROMPTS.get(lang or "en"))
    except TypeError as e:
        if "metadata_errors" in str(e):
            die("the installed PyAV is too new for faster-whisper. Run: " +
                "python -m pip install \"av>=11,<14\"  (setup.py does this automatically)")
        raise
    words, segments = [], []
    for s in segs:
        first = len(words)
        for w in (s.words or []):
            text = w.word.strip()
            if not text:
                continue
            words.append({"i": len(words), "w": text, "s": round(w.start, 3), "e": round(max(w.end, w.start + 0.02), 3), "p": round(w.probability, 3)})
        if len(words) > first:
            segments.append({"s": round(s.start, 3), "e": round(s.end, 3), "w0": first, "w1": len(words) - 1, "text": s.text.strip()})
        print(f"  {s.end:7.1f}s / {info['duration']:.1f}s", end="\r", flush=True)
    print()
    detected = tinfo.language if lang is None else lang
    out = {"source": src, "language": detected, "model": model, "duration": info["duration"], "words": words, "segments": segments}
    json.dump(out, open(os.path.join(work, "transcript.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    write_txt(os.path.join(work, "transcript.txt"), words, info["duration"], "Transcript of the original video")
    save_state(work, source=src, language=detected, whisper_model=model, source_info=info,
               source_aspect=__import__("common").source_aspect(info))
    print(json.dumps({"work": work, "language": detected, "words": len(words), "device": dev,
                      "seconds": round(time.time() - t0, 1), "transcript": os.path.join(work, "transcript.txt")}, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
