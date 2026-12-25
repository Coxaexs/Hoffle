// Builds the AI voices' worker into public/assets/voice-ai/ and copies the
// onnxruntime-web runtime it needs (the WebGPU one) next to it, the way
// build-tts-worker.mjs does for speech. The models themselves are too big for
// git; public/assets/voice-ai/models/ holds them where the app is served.
//
//   node scripts/build-ai-voice-worker.mjs
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public/assets/voice-ai");
mkdirSync(join(out, "ort"), { recursive: true });

await build({
  entryPoints: [join(root, "app/lib/ai-voice/worker/ai-voice-worker.ts")],
  outfile: join(out, "worker.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "eof",
  logLevel: "warning",
});

const ort = join(root, "node_modules/onnxruntime-web/dist");
// Gzipped: a file over 25 MB stops the server from starting at all.
writeFileSync(join(out, "ort/ort-wasm-simd-threaded.asyncify.wasm.gz"), gzipSync(readFileSync(join(ort, "ort-wasm-simd-threaded.asyncify.wasm")), { level: 9 }));
rmSync(join(out, "ort/ort-wasm-simd-threaded.asyncify.wasm"), { force: true });
// Renamed to .js: servers often send .mjs with a type browsers will not import.
copyFileSync(join(ort, "ort-wasm-simd-threaded.asyncify.mjs"), join(out, "ort/ort-wasm-simd-threaded.asyncify.js"));
copyFileSync(join(root, "app/lib/ai-voice/NOTICE"), join(out, "NOTICE"));
console.log("AI voice worker built into public/assets/voice-ai/");
