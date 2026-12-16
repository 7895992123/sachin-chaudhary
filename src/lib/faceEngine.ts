import * as faceapi from '@vladmandic/face-api';
import type { ExtractedFaceData, StudentRecord } from '../types';

const MODEL_BASE_URL = '/models';
const MAX_THUMBNAIL_LENGTH = 80000;
export const DEFAULT_MATCH_DISTANCE_THRESHOLD = 0.54;

let modelsPromise: Promise<void> | null = null;
let modelsLoaded = false;

export async function ensureFaceModelsLoaded(): Promise<void> {
  if (modelsLoaded) return;
  if (!modelsPromise) {
    modelsPromise = (async () => {
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_BASE_URL),
        faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_BASE_URL),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_BASE_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_BASE_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_BASE_URL),
      ]);
      modelsLoaded = true;
    })().catch((err) => {
      modelsPromise = null;
      throw err;
    });
  }
  return modelsPromise;
}

export function areFaceModelsLoaded(): boolean {
  return modelsLoaded;
}

export type FaceQualityStatus = 'no-face' | 'too-far' | 'off-center' | 'ready';

export interface LiveFaceDetectionBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  quality: FaceQualityStatus;
  landmarks: Array<{ x: number; y: number }>;
}

export async function detectLiveFaceBox(
  video: HTMLVideoElement,
  mirrored: boolean = false
): Promise<LiveFaceDetectionBox | null> {
  if (!modelsLoaded || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }

  const detection = await faceapi
    .detectSingleFace(
      video,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 256, scoreThreshold: 0.45 })
    )
    .withFaceLandmarks(true);

  if (!detection) return null;

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cw = video.clientWidth || vw;
  const ch = video.clientHeight || vh;
  const scale = Math.max(cw / vw, ch / vh);
  const renderedW = vw * scale;
  const renderedH = vh * scale;
  const offsetX = (renderedW - cw) / 2;
  const offsetY = (renderedH - ch) / 2;

  const toViewportNorm = (px: number, py: number) => {
    const rawX = mirrored ? vw - px : px;
    return {
      x: (rawX * scale - offsetX) / cw,
      y: (py * scale - offsetY) / ch,
    };
  };

  const { x, y, width, height } = detection.detection.box;
  const topLeft = toViewportNorm(mirrored ? x + width : x, y);
  const normW = (width * scale) / cw;
  const normH = (height * scale) / ch;
  const normX = topLeft.x;
  const normY = topLeft.y;

  const centerX = normX + normW / 2;
  const centerY = normY + normH / 2;

  let quality: FaceQualityStatus = 'ready';
  if (normW < 0.12 || normH < 0.14) {
    quality = 'too-far';
  } else if (
    centerX < 0.14 ||
    centerX > 0.86 ||
    centerY < 0.12 ||
    centerY > 0.88
  ) {
    quality = 'off-center';
  }

  // Extract key facial landmark points (eyes, nose, mouth contour subset) mapped to viewport
  const positions = detection.landmarks.positions;
  const keyIndices = [36, 39, 42, 45, 30, 33, 48, 54, 51, 57];
  const landmarks = keyIndices
    .map((idx) => positions[idx])
    .filter(Boolean)
    .map((pt) => toViewportNorm(pt.x, pt.y));

  return {
    x: normX,
    y: normY,
    width: normW,
    height: normH,
    score: detection.detection.score,
    quality,
    landmarks,
  };
}

function getSourceDimensions(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement
): { width: number; height: number } {
  if (source instanceof HTMLVideoElement) {
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if (source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth || source.width,
      height: source.naturalHeight || source.height,
    };
  }
  return { width: source.width, height: source.height };
}

function createEnhancedCanvas(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement
): HTMLCanvasElement {
  const { width, height } = getSourceDimensions(source);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.filter = 'contrast(1.12) brightness(1.12)';
    ctx.drawImage(source, 0, 0, width, height);
  }
  return canvas;
}

export function l2NormalizeDescriptor(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function averageDescriptors(descriptors: number[][]): number[] {
  if (descriptors.length === 0) return [];
  if (descriptors.length === 1) return l2NormalizeDescriptor(descriptors[0]);
  const length = descriptors[0].length;
  const avg = new Array<number>(length).fill(0);
  for (const desc of descriptors) {
    for (let i = 0; i < length; i += 1) {
      avg[i] += desc[i];
    }
  }
  for (let i = 0; i < length; i += 1) {
    avg[i] /= descriptors.length;
  }
  return l2NormalizeDescriptor(avg);
}

export function createFaceThumbnailDataUrl(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  box?: { x: number; y: number; width: number; height: number }
): string {
  const { width: srcW, height: srcH } = getSourceDimensions(source);
  if (!srcW || !srcH) {
    throw new Error('Image source has zero dimensions.');
  }

  const canvas = document.createElement('canvas');
  const size = 192;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context.');
  }

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (box) {
    const padX = box.width * 0.35;
    const padY = box.height * 0.35;
    const cropSize = Math.min(
      srcW,
      srcH,
      Math.max(box.width + padX * 2, box.height + padY * 2)
    );
    const centerX = box.x + box.width / 2;
    const centerY = box.y + box.height / 2;
    sx = Math.max(0, Math.min(srcW - cropSize, centerX - cropSize / 2));
    sy = Math.max(0, Math.min(srcH - cropSize, centerY - cropSize / 2));
    sw = cropSize;
    sh = cropSize;
  } else {
    const minSide = Math.min(srcW, srcH);
    sx = (srcW - minSide) / 2;
    sy = (srcH - minSide) / 2;
    sw = minSide;
    sh = minSide;
  }

  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, size, size);

  let quality = 0.78;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > MAX_THUMBNAIL_LENGTH && quality > 0.3) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

async function detectWithBestPipeline(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement
) {
  // Priority 1: High-accuracy SSD MobileNetV1 + 68-point facial landmarks
  let result = await faceapi
    .detectSingleFace(
      source,
      new faceapi.SsdMobilenetv1Options({ minConfidence: 0.45 })
    )
    .withFaceLandmarks()
    .withFaceDescriptor();

  // Priority 2: High-res TinyFaceDetector (inputSize 512) fallback
  if (!result) {
    result = await faceapi
      .detectSingleFace(
        source,
        new faceapi.TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.35 })
      )
      .withFaceLandmarks()
      .withFaceDescriptor();
  }

  // Priority 3: Brightness/contrast-normalized pass for low-light or backlit scenes
  if (!result) {
    const enhanced = createEnhancedCanvas(source);
    result = await faceapi
      .detectSingleFace(
        enhanced,
        new faceapi.SsdMobilenetv1Options({ minConfidence: 0.38 })
      )
      .withFaceLandmarks()
      .withFaceDescriptor();
  }

  return result;
}

function normalizeSourceScale(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  maxDimension: number = 1024
): HTMLVideoElement | HTMLCanvasElement | HTMLImageElement {
  const { width, height } = getSourceDimensions(source);
  if (width <= maxDimension && height <= maxDimension) {
    return source;
  }
  const scale = maxDimension / Math.max(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  return source;
}

export async function extractFaceDescriptor(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement
): Promise<ExtractedFaceData | null> {
  await ensureFaceModelsLoaded();

  const { width, height } = getSourceDimensions(source);
  if (width === 0 || height === 0) return null;

  const workingSource = normalizeSourceScale(source, 1024);
  const result = await detectWithBestPipeline(workingSource);
  if (!result) return null;

  const box = {
    x: result.detection.box.x,
    y: result.detection.box.y,
    width: result.detection.box.width,
    height: result.detection.box.height,
  };

  const thumbnailDataUrl = createFaceThumbnailDataUrl(workingSource, box);

  return {
    descriptor: l2NormalizeDescriptor(Array.from(result.descriptor)),
    thumbnailDataUrl,
    detectionScore: result.detection.score,
    box,
  };
}

export async function extractMultiFrameFaceDescriptor(
  captureFrameFn: () => HTMLCanvasElement | null,
  frameCount: number = 3,
  intervalMs: number = 90
): Promise<ExtractedFaceData | null> {
  await ensureFaceModelsLoaded();

  const validSamples: ExtractedFaceData[] = [];

  for (let i = 0; i < frameCount; i += 1) {
    const frame = captureFrameFn();
    if (frame) {
      const sample = await extractFaceDescriptor(frame);
      if (sample) {
        validSamples.push(sample);
      }
    }
    if (i < frameCount - 1) {
      await new Promise((resolve) => window.setTimeout(resolve, intervalMs));
    }
  }

  if (validSamples.length === 0) return null;

  // Pick sharpest/highest detection score frame for the thumbnail
  const bestSample = validSamples.reduce((best, curr) =>
    curr.detectionScore > best.detectionScore ? curr : best
  );

  return {
    descriptor: averageDescriptors(validSamples.map((s) => s.descriptor)),
    thumbnailDataUrl: bestSample.thumbnailDataUrl,
    detectionScore: bestSample.detectionScore,
    box: bestSample.box,
  };
}

export function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export interface StudentMatchResult {
  matchedStudent: StudentRecord | null;
  distance: number;
  confidence: number;
}

export function distanceToConfidence(distance: number): number {
  const clamped = Math.max(0, Math.min(0.85, distance));
  return Math.round((1 - clamped / 0.85) * 100);
}

export function findBestStudentMatch(
  probeDescriptor: number[],
  students: StudentRecord[],
  threshold: number = DEFAULT_MATCH_DISTANCE_THRESHOLD
): StudentMatchResult {
  const normalizedProbe = l2NormalizeDescriptor(probeDescriptor);
  let bestStudent: StudentRecord | null = null;
  let bestDistance = Infinity;

  for (const student of students) {
    if (!student.active || !Array.isArray(student.faceDescriptor) || student.faceDescriptor.length !== 128) {
      continue;
    }
    const normalizedRef = l2NormalizeDescriptor(student.faceDescriptor);
    const dist = faceapi.euclideanDistance(normalizedProbe, normalizedRef);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestStudent = student;
    }
  }

  if (!bestStudent || bestDistance > threshold) {
    return {
      matchedStudent: null,
      distance: Number.isFinite(bestDistance) ? Number(bestDistance.toFixed(4)) : 1,
      confidence: Number.isFinite(bestDistance) ? distanceToConfidence(bestDistance) : 0,
    };
  }

  return {
    matchedStudent: bestStudent,
    distance: Number(bestDistance.toFixed(4)),
    confidence: distanceToConfidence(bestDistance),
  };
}
