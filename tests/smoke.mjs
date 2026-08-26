import PixelPanda from "../dist/index.js";

const key = process.env.PIXELPANDA_API_KEY;
if (!key) { console.error("Set PIXELPANDA_API_KEY"); process.exit(1); }
const pp = new PixelPanda(key);

const URL_IMG = "https://pixelpanda.ai/static/images/ai-photo-studio-gallery-01-before.webp";
const LOCAL_IMG = process.env.LOCAL_IMG;

const results = {};
async function step(name, fn) {
  try {
    const r = await fn();
    results[name] = "PASS " + JSON.stringify(r).slice(0, 120);
  } catch (e) {
    results[name] = "FAIL " + e.message;
  }
  console.log(name + ": " + results[name]);
}

await step("upscale(url,2x)", () => pp.upscale(URL_IMG, { scale: 2, quality: "fast" }));
if (LOCAL_IMG) await step("removeBackground(local)", () => pp.removeBackground(LOCAL_IMG));
await step("imageToPrompt(url)", () => pp.imageToPrompt(URL_IMG));
await step("edit(url)", () => pp.edit(URL_IMG, "make the background pure white"));

const fails = Object.values(results).filter((v) => v.startsWith("FAIL")).length;
console.log(fails === 0 ? "\nALL PASS" : `\n${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
