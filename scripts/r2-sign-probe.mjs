// Offline signature sanity: fake creds against the real R2 endpoint.
// Expect HTTP 403 (auth evaluated, key invalid) — a 400 would mean our
// SigV4/endpoint shape is malformed. Never uses real credentials.
import { AwsClient } from "aws4fetch";

const acct = "a".repeat(32);
const client = new AwsClient({ accessKeyId: "AKIAFAKEFAKEFAKEFAKE", secretAccessKey: "fake-secret-0123456789abcdef0123456789abcdef" });
const url = `https://${acct}.r2.cloudflarestorage.com/test-bucket/hello.txt`;
const res = await client.fetch(url, { method: "PUT", body: new Uint8Array([104, 105]), headers: { "Content-Type": "text/plain" } });
const txt = await res.text();
console.log("status:", res.status);
console.log("body:", txt.slice(0, 200));
console.log(res.status === 403 || res.status === 401 ? "SIGNING-OK (auth evaluated; key rejected as expected)" : "CHECK-STOP");
