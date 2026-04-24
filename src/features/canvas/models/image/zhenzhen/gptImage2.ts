import type { ImageModelDefinition } from '../../types';
import { createFixedResolutionPricing } from '@/features/canvas/pricing';

export const ZHENZHEN_GPT_IMAGE_2_MODEL_ID = 'zhenzhen/gpt-image-2';

const GPT_IMAGE_2_ASPECT_RATIOS = [
  '16:9',
  '4:3',
  '4:5',
  '3:2',
  '1:1',
  '2:3',
  '3:4',
  '5:4',
  '9:16',
  '21:9',
] as const;

const GPT_IMAGE_2_QUALITY_LEVELS = [
  { value: '1K', label: '1K' },
  { value: '2K', label: '2K' },
  { value: '4K', label: '4K' },
] as const;

const GPT_IMAGE_2_MAX_EDGE = 3840;
const GPT_IMAGE_2_MAX_PIXELS = 8_294_400;
const GPT_IMAGE_2_MIN_PIXELS = 655_360;
const GPT_IMAGE_2_GRID_STEP = 16;
const GPT_IMAGE_2_MAX_RATIO = 3;
const GPT_IMAGE_2_BASE_SQUARE_BY_QUALITY: Record<string, number> = {
  '1K': 1024,
  '2K': 2048,
  '4K': 4096,
};

function gcd(left: number, right: number): number {
  let a = Math.abs(left);
  let b = Math.abs(right);

  while (b !== 0) {
    const next = a % b;
    a = b;
    b = next;
  }

  return a || 1;
}

function lcm(left: number, right: number): number {
  return Math.abs(left * right) / gcd(left, right);
}

function parseAspectRatio(aspectRatio: string): { widthRatio: number; heightRatio: number } {
  const [rawWidth = '1', rawHeight = '1'] = aspectRatio.split(':');
  const widthRatio = Math.max(1, Math.round(Number(rawWidth) || 1));
  const heightRatio = Math.max(1, Math.round(Number(rawHeight) || 1));
  const divisor = gcd(widthRatio, heightRatio);

  return {
    widthRatio: widthRatio / divisor,
    heightRatio: heightRatio / divisor,
  };
}

function resolveGptImage2RequestSize(resolution: string | undefined, aspectRatio: string | undefined): string {
  const requestedQuality = resolution && GPT_IMAGE_2_BASE_SQUARE_BY_QUALITY[resolution]
    ? resolution
    : '1K';
  const baseSquare = GPT_IMAGE_2_BASE_SQUARE_BY_QUALITY[requestedQuality];
  const targetArea = Math.min(baseSquare * baseSquare, GPT_IMAGE_2_MAX_PIXELS);
  const { widthRatio, heightRatio } = parseAspectRatio(aspectRatio ?? '1:1');
  const longerSide = Math.max(widthRatio, heightRatio);
  const shorterSide = Math.min(widthRatio, heightRatio);

  if (longerSide / shorterSide > GPT_IMAGE_2_MAX_RATIO) {
    return '1024x1024';
  }

  const widthFactor = GPT_IMAGE_2_GRID_STEP / gcd(widthRatio, GPT_IMAGE_2_GRID_STEP);
  const heightFactor = GPT_IMAGE_2_GRID_STEP / gcd(heightRatio, GPT_IMAGE_2_GRID_STEP);
  const multiplierStep = lcm(widthFactor, heightFactor);
  const areaPerMultiplier =
    widthRatio * heightRatio * multiplierStep * multiplierStep;
  const maxByArea = Math.floor(Math.sqrt(targetArea / areaPerMultiplier));
  const maxByEdge = Math.floor(
    GPT_IMAGE_2_MAX_EDGE / Math.max(widthRatio * multiplierStep, heightRatio * multiplierStep)
  );
  const minByPixels = Math.ceil(Math.sqrt(GPT_IMAGE_2_MIN_PIXELS / areaPerMultiplier));

  const multiplier = Math.max(
    minByPixels,
    Math.min(Math.max(1, maxByArea), Math.max(1, maxByEdge))
  );
  const width = widthRatio * multiplierStep * multiplier;
  const height = heightRatio * multiplierStep * multiplier;

  return `${width}x${height}`;
}

export const imageModel: ImageModelDefinition = {
  id: ZHENZHEN_GPT_IMAGE_2_MODEL_ID,
  mediaType: 'image',
  displayName: 'GPT Image 2 (Zhenzhen)',
  providerId: 'zhenzhen',
  description: 'Zhenzhen · GPT Image 2 图像生成与编辑',
  eta: '1min',
  expectedDurationMs: 60000,
  defaultAspectRatio: '1:1',
  defaultResolution: '1K',
  aspectRatios: GPT_IMAGE_2_ASPECT_RATIOS.map((value) => ({ value, label: value })),
  resolutions: [...GPT_IMAGE_2_QUALITY_LEVELS],
  extraParamsSchema: [
    {
      key: 'quality',
      label: 'Quality',
      labelKey: 'modelParams.imageQuality',
      type: 'enum',
      defaultValue: 'auto',
      options: [
        { value: 'auto', label: 'Auto', labelKey: 'modelParams.imageQualityAuto' },
        { value: 'low', label: 'Low', labelKey: 'modelParams.imageQualityLow' },
        { value: 'medium', label: 'Medium', labelKey: 'modelParams.imageQualityMedium' },
        { value: 'high', label: 'High', labelKey: 'modelParams.imageQualityHigh' },
      ],
    },
  ],
  defaultExtraParams: {
    quality: 'auto',
  },
  pricing: createFixedResolutionPricing({
    currency: 'CNY',
    standardRates: {
      '1K': 0.054,
      '2K': 0.054,
      '4K': 0.054,
    },
  }),
  resolveRequest: ({ referenceImageCount, resolution, aspectRatio }) => ({
    requestModel: ZHENZHEN_GPT_IMAGE_2_MODEL_ID,
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
    requestSize: resolveGptImage2RequestSize(resolution, aspectRatio),
  }),
};
