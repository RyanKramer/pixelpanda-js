/**
 * PixelPanda JavaScript/TypeScript SDK
 *
 * Process images with AI from code: upscale, remove backgrounds, enhance,
 * edit with a prompt, reverse-engineer prompts, generate product photography,
 * complete ad packs, and UGC videos.
 *
 * ```ts
 * import PixelPanda from "pixelpanda";
 *
 * const pp = new PixelPanda("pk_live_...");       // or PIXELPANDA_API_KEY env
 * const res = await pp.upscale("art.png", { scale: 4 });
 * console.log(res.result_url);
 * ```
 *
 * Get an API key: https://pixelpanda.ai/developers
 */

import { readFile } from "node:fs/promises";

/** A local file path, raw bytes, or a public http(s) URL. */
export type ImageSource = string | Uint8Array | ArrayBuffer;

export interface PixelPandaOptions {
  /** Override the API host (self-hosted / testing). */
  baseUrl?: string;
  /** Per-request timeout in milliseconds. Default 120 000. */
  timeoutMs?: number;
}

export interface ProcessResult {
  status: string;
  result_url?: string;
  credits_used?: number;
  credits_remaining?: number;
  [key: string]: unknown;
}

export interface PromptResult extends ProcessResult {
  prompts?: {
    general?: string;
    flux?: string;
    midjourney?: string;
    stable_diffusion?: { positive?: string; negative?: string };
    [key: string]: unknown;
  };
}

export interface Job {
  job_id?: string;
  status?: string;
  results?: unknown[];
  [key: string]: unknown;
}

export class PixelPandaError extends Error {
  constructor(
    public statusCode: number,
    public detail: string,
  ) {
    super(`PixelPanda API error ${statusCode}: ${detail}`);
    this.name = "PixelPandaError";
  }
}

export class PixelPanda {
  private apiKey: string;
  private baseUrl: string;
  private timeoutMs: number;

  constructor(apiKey?: string, options: PixelPandaOptions = {}) {
    this.apiKey =
      apiKey ??
      (typeof process !== "undefined" ? process.env.PIXELPANDA_API_KEY ?? "" : "");
    if (!this.apiKey) {
      throw new Error(
        "No API key. Pass new PixelPanda(apiKey) or set PIXELPANDA_API_KEY. " +
          "Get one at https://pixelpanda.ai/developers",
      );
    }
    this.baseUrl = (options.baseUrl ?? "https://pixelpanda.ai").replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  // ── internals ────────────────────────────────────────────────────

  private async request<T>(
    method: string,
    path: string,
    body?: Record<string, unknown> | FormData,
    timeoutMs?: number,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      "User-Agent": "pixelpanda-js/0.1.0",
    };
    let payload: BodyInit | undefined;
    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(timeoutMs ?? this.timeoutMs),
    });
    if (!res.ok) {
      let detail: string;
      try {
        const j = (await res.json()) as Record<string, unknown>;
        detail = String(j.detail ?? j.error ?? JSON.stringify(j).slice(0, 300));
      } catch {
        detail = (await res.text().catch(() => "")).slice(0, 300);
      }
      throw new PixelPandaError(res.status, detail);
    }
    return (await res.json()) as T;
  }

  /** Build the `{image_url | image_base64}` body accepted by v2 endpoints. */
  private async imagePayload(
    image: ImageSource,
  ): Promise<{ image_url?: string; image_base64?: string }> {
    if (typeof image === "string") {
      if (/^https?:\/\//.test(image)) return { image_url: image };
      const data = await readFile(image);
      return { image_base64: data.toString("base64") };
    }
    const bytes = image instanceof ArrayBuffer ? new Uint8Array(image) : image;
    return { image_base64: Buffer.from(bytes).toString("base64") };
  }

  // ── image processing ─────────────────────────────────────────────

  /** AI-upscale 2x/4x (1 credit) or 8x (2 credits). */
  async upscale(
    image: ImageSource,
    options: { scale?: 2 | 4 | 8; quality?: "fast" | "balanced" | "high" } = {},
  ): Promise<ProcessResult> {
    const body = {
      ...(await this.imagePayload(image)),
      scale: options.scale ?? 4,
      quality: options.quality ?? "balanced",
    };
    return this.request("POST", "/api/v2/upscale", body, 600_000);
  }

  /** Remove the background; returns a transparent PNG URL. 1 credit. */
  async removeBackground(image: ImageSource): Promise<ProcessResult> {
    return this.request(
      "POST",
      "/api/v2/remove-background",
      await this.imagePayload(image),
    );
  }

  /** Sharpen, de-noise and fix lighting with AI. 1 credit. */
  async enhance(image: ImageSource): Promise<ProcessResult> {
    return this.request("POST", "/api/v2/enhance", await this.imagePayload(image), 300_000);
  }

  /** Edit an image with a text instruction (FLUX Kontext). 2 credits. */
  async edit(image: ImageSource, prompt: string): Promise<ProcessResult> {
    const body = { ...(await this.imagePayload(image)), prompt };
    return this.request("POST", "/api/v2/edit", body, 300_000);
  }

  /** Reverse-engineer an image into AI-art prompts. 1 credit. */
  async imageToPrompt(image: ImageSource): Promise<PromptResult> {
    return this.request(
      "POST",
      "/api/v2/image-to-prompt",
      await this.imagePayload(image),
    );
  }

  // ── product library + generation ─────────────────────────────────

  /** Save a product image to your library; returns a reusable UUID. Free. */
  async uploadProduct(
    image: ImageSource,
    options: { name?: string; category?: string } = {},
  ): Promise<Record<string, unknown>> {
    const payload = await this.imagePayload(image);
    let b64 = payload.image_base64;
    if (!b64 && payload.image_url) {
      const res = await fetch(payload.image_url, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      b64 = Buffer.from(await res.arrayBuffer()).toString("base64");
    }
    const body: Record<string, unknown> = { image: b64, filename: "product.png" };
    if (options.name) body.name = options.name;
    if (options.category) body.category = options.category;
    return this.request("POST", "/api/v2/products", body);
  }

  /** Generate AI scene photos for a saved product. 1 credit/scene. */
  async generateScenes(
    productUuid: string,
    options: { numScenes?: number; wait?: boolean; pollIntervalMs?: number; timeoutMs?: number } = {},
  ): Promise<Job> {
    const job = await this.request<Job>("POST", "/api/v2/generate/scenes", {
      product_uuid: productUuid,
      num_scenes: options.numScenes ?? 6,
    });
    if (options.wait === false || !job.job_id) return job;
    return this.waitForJob(job.job_id, options);
  }

  /** Zero-setup: one product image URL in, AI scene photos out. 1 credit/photo. */
  async generateProductPhotos(
    image: ImageSource,
    options: { numPhotos?: number; wait?: boolean; pollIntervalMs?: number; timeoutMs?: number } = {},
  ): Promise<Job> {
    const payload = await this.imagePayload(image);
    const job = await this.request<Job>("POST", "/api/v2/generate/scenes-from-url", {
      ...payload,
      num_scenes: options.numPhotos ?? 4,
    });
    if (options.wait === false || !job.job_id) return job;
    return this.waitForJob(job.job_id, options);
  }

  // ── ad packs & video ─────────────────────────────────────────────

  /** Turn a product page URL into photos + static ads + captions (and optionally a UGC video). */
  async createAdPack(
    productUrl: string,
    options: { includeVideo?: boolean } = {},
  ): Promise<Job> {
    return this.request("POST", "/api/v2/ad-pack", {
      url: productUrl,
      include_images: true,
      include_ads: true,
      include_captions: true,
      include_animations: false,
      include_video: options.includeVideo ?? false,
    });
  }

  /** Fetch an ad pack job with its photos, ads, captions (and video). */
  async getAdPack(jobId: string | number): Promise<Job> {
    return this.request("GET", `/api/v2/ad-pack/${jobId}`);
  }

  /** Turn a still image into a talking UGC-style video. 50 credits. Async. */
  async generateVideo(
    image: ImageSource,
    options: { script?: string; durationSeconds?: number } = {},
  ): Promise<Job> {
    const payload = await this.imagePayload(image);
    return this.request("POST", "/api/v2/generate/video", {
      ...payload,
      script: options.script ?? "",
      duration: options.durationSeconds ?? 5,
    });
  }

  /** Fetch a UGC video job and its finished video URL. */
  async getVideoJob(jobId: string | number): Promise<Job> {
    return this.request("GET", `/api/v2/jobs/video/${jobId}`);
  }

  // ── jobs ─────────────────────────────────────────────────────────

  /** Fetch the current state of an async generation job. */
  async getJob(jobId: string | number): Promise<Job> {
    return this.request("GET", `/api/v2/jobs/${jobId}`);
  }

  /** Poll a job until it completes or fails. */
  async waitForJob(
    jobId: string | number,
    options: { pollIntervalMs?: number; timeoutMs?: number } = {},
  ): Promise<Job> {
    const poll = options.pollIntervalMs ?? 5_000;
    const deadline = Date.now() + (options.timeoutMs ?? 600_000);
    for (;;) {
      const job = await this.getJob(jobId);
      if (job.status === "completed" || job.status === "failed") return job;
      if (Date.now() > deadline) {
        throw new Error(`Job ${jobId} still ${job.status} after timeout`);
      }
      await new Promise((r) => setTimeout(r, poll));
    }
  }
}

export default PixelPanda;
