// unit-test the two new gate regexes exactly as they live in route.ts
const FILE_ASK = /(\.html|\.css|\.svg|website|web\s?page|landing page|single file|as a file|html file|css file|html page|css page|browser game|\bgame\b|arcade|playable|\bsnake\b|tetris|\bpong\b|breakout|flappy|space invaders|minesweeper|wordle|2048 game|tic.?tac.?toe|memory game|quiz game|platformer|three\.?js|web ?app|calculator|to.?do app|kanban)/i;
const NEEDS_JOB = /(\.(xlsx|pptx|docx|csv|html|css|js|ts|tsx|jsx|py|md|json|xml|svg|txt)\b|excel|spreadsheet|workbook|powerpoint|presentation|slides|deck|ppt\b|website|web\s?page|landing page|html|css|browser game|\bgame\b|arcade|playable|\bsnake\b|tetris|\bpong\b|breakout|flappy|space invaders|minesweeper|wordle|2048 game|tic.?tac.?toe|memory game|quiz game|platformer|three\.?js|web ?app|calculator|to.?do app|kanban)/i;
const VERB_FILE = /\b(make|create|build|write|generate|design|code|give|need|want)\b/i;
const VERB_JOB = /\b(make|create|build|write|generate|design|produce|prepare|give|need|want)\b/i;
const fileAsk = q => VERB_FILE.test(q) && FILE_ASK.test(q);
const needsJob = q => VERB_JOB.test(q) && NEEDS_JOB.test(q);

const cases = [
  // [text, expectFileAsk, expectNeedsJob]
  ["make a snake game", true, true],
  ["make snake game", true, true],
  ["build me a tetris game with levels", true, true],
  ["create a pong game", true, true],
  ["make a browser game like flappy bird", true, true],
  ["build a quiz game about space", true, true],
  ["make a full stack website with login", true, true],
  ["create a website for my portfolio", true, true],
  ["build a web app for todos", true, true],
  ["write index.html for a landing page", true, true],
  ["make an excel spreadsheet", false, true],          // xlsx lane: NEEDS_JOB only — pre-existing
  ["generate a powerpoint about mars", false, true],   // pptx lane: NEEDS_JOB only — pre-existing
  ["write a js function to sort an array", false, false], // plain code ask stays chat
  ["who won the game last night", false, false],       // no creation verb
  ["tell me about snake venom", false, false],         // no creation verb
  ["hello", false, false],
  ["what is 2+2", false, false],
];
let bad = 0;
for (const [q, f, j] of cases) {
  const gf = fileAsk(q), gj = needsJob(q);
  const ok = gf === f && gj === j;
  if (!ok) bad++;
  console.log((ok ? "PASS" : "FAIL") + `  fileAsk=${gf} needsJob=${gj}  "${q}"`);
}
console.log(bad ? `${bad} FAILURES` : "ALL GATES PASS");
process.exit(bad ? 1 : 0);
