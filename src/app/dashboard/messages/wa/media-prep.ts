/**
 * File scelti per la chat, preparati prima dell'invio come fa WhatsApp:
 * le foto diventano JPEG (anche le HEIC dell'iPhone, se il browser le apre)
 * e si rimpiccioliscono sotto i 5 MB che WhatsApp accetta.
 */

export type MediaKindOut = "image" | "video" | "audio" | "document";

export const MAX_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 2560;

export type PreparedFile = {
  id: string;
  file: File;
  kind: MediaKindOut;
  /** Anteprima locale (foto e video). */
  previewUrl: string | null;
  /** Video in un formato che WhatsApp non mostra come video (es. .mov dell'iPhone): arriva come file. */
  asDocument: boolean;
  error: string | null;
};

export function kindOf(mime: string): MediaKindOut {
  if (mime === "image/jpeg" || mime === "image/png") return "image";
  if (mime === "video/mp4" || mime === "video/3gpp") return "video";
  if (/^audio\/(ogg|mpeg|mp4|aac|amr)$/.test(mime)) return "audio";
  return "document";
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image"));
    };
    img.src = url;
  });
}

async function toJpeg(file: File): Promise<File> {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.86, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= MAX_IMAGE_BYTES) {
      return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
    }
  }
  throw new Error("too-big");
}

let counter = 0;

export async function prepareFile(file: File, asDocument = false): Promise<PreparedFile> {
  const id = `f${Date.now()}-${counter++}`;
  const mime = (file.type || "").toLowerCase();
  if (file.size > MAX_BYTES) {
    return { id, file, kind: "document", previewUrl: null, asDocument: true, error: "Supera i 16 MB" };
  }
  // Le GIF WhatsApp non le accetta come foto: arrivano come file.
  if (!asDocument && mime.startsWith("image/") && mime !== "image/svg+xml" && mime !== "image/gif") {
    try {
      let out = file;
      if ((mime !== "image/jpeg" && mime !== "image/png") || file.size > MAX_IMAGE_BYTES) out = await toJpeg(file);
      else {
        const img = await loadImage(file);
        if (Math.max(img.naturalWidth, img.naturalHeight) > 4096) out = await toJpeg(file);
      }
      return { id, file: out, kind: "image", previewUrl: URL.createObjectURL(out), asDocument: false, error: null };
    } catch {
      // Formato che il browser non apre: si manda così com'è, come file.
    }
  }
  const kind = asDocument ? "document" : kindOf(mime);
  const isVideo = mime.startsWith("video/");
  return {
    id,
    file,
    kind,
    previewUrl: isVideo ? URL.createObjectURL(file) : null,
    asDocument: asDocument || (isVideo && kind === "document"),
    error: null,
  };
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

/** Invio con avanzamento (fetch non lo dà): onProgress da 0 a 1. */
export function uploadMedia(
  form: FormData,
  onProgress: (fraction: number) => void
): Promise<{ success: true; messageId: string } | { success: false; error: string; messageId?: string | null }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/whatsapp/send-media");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      const body = xhr.response as { success?: boolean; error?: string; messageId?: string } | null;
      if (body?.success && body.messageId) resolve({ success: true, messageId: body.messageId });
      else resolve({ success: false, error: body?.error ?? "Invio non riuscito.", messageId: body?.messageId ?? null });
    };
    xhr.onerror = () => resolve({ success: false, error: "Connessione assente: riprova." });
    xhr.send(form);
  });
}
