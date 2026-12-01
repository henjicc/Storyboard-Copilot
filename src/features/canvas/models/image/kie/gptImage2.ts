import type {
  ImageModelDefinition,
} from "../../types";
import { createFixedResolutionPricing } from "@/features/canvas/pricing";

export const KIE_GPT_IMAGE_2_MODEL_ID = "kie/gpt-image-2";
export const KIE_GPT_IMAGE_2_TEXT_TO_IMAGE_MODEL =
  "kie/gpt-image-2-text-to-image";
export const KIE_GPT_IMAGE_2_IMAGE_TO_IMAGE_MODEL =
  "kie/gpt-image-2-image-to-image";
export const KIE_GPT_IMAGE_2_SQUARE_FALLBACK_ASPECT_RATIO = "4:5";

const KIE_GPT_IMAGE_2_ASPECT_RATIOS = [
  "1:1",
  "5:4",
  "9:16",
  "21:9",
  "16:9",
  "4:3",
  "3:2",
  "4:5",
  "3:4",
  "2:3",
] as const;

const ALL_RESOLUTION_OPTIONS = [
  { value: "1K", label: "1K" },
  { value: "2K", label: "2K" },
  { value: "4K", label: "4K" },
];

export function normalizeKieGptImage2AutoAspectRatio(
  aspectRatio: string,
): string {
  return aspectRatio === "1:1"
    ? KIE_GPT_IMAGE_2_SQUARE_FALLBACK_ASPECT_RATIO
    : aspectRatio;
}

export function isKieGptImage2SquareFourKCombination(
  aspectRatio: string | undefined,
  resolution: string | undefined,
): boolean {
  return aspectRatio === "1:1" && resolution === "4K";
}

export const imageModel: ImageModelDefinition = {
  id: KIE_GPT_IMAGE_2_MODEL_ID,
  mediaType: "image",
  displayName: "GPT Image 2 (KIE)",
  providerId: "kie",
  description: "KIE · GPT Image 2 图像生成与编辑",
  eta: "1min",
  expectedDurationMs: 60000,
  defaultAspectRatio: "1:1",
  defaultResolution: "1K",
  aspectRatios: KIE_GPT_IMAGE_2_ASPECT_RATIOS.map((value) => ({
    value,
    label: value,
  })),
  resolutions: ALL_RESOLUTION_OPTIONS,
  pricing: createFixedResolutionPricing({
    currency: "USD",
    standardRates: {
      "1K": 0.015,
      "2K": 0.025,
      "4K": 0.04,
    },
  }),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel:
      referenceImageCount > 0
        ? KIE_GPT_IMAGE_2_IMAGE_TO_IMAGE_MODEL
        : KIE_GPT_IMAGE_2_TEXT_TO_IMAGE_MODEL,
    modeLabel: referenceImageCount > 0 ? "编辑模式" : "生成模式",
  }),
};
