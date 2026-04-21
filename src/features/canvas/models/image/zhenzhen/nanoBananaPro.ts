import type { ImageModelDefinition } from '../../types';
import { createFixedResolutionPricing } from '@/features/canvas/pricing';

export const ZHENZHEN_NANO_BANANA_PRO_MODEL_ID = 'zhenzhen/nano-banana-pro';

const ZHENZHEN_NANO_BANANA_PRO_ASPECT_RATIOS = [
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

export const imageModel: ImageModelDefinition = {
  id: ZHENZHEN_NANO_BANANA_PRO_MODEL_ID,
  mediaType: 'image',
  displayName: 'Nano Banana Pro (Zhenzhen)',
  providerId: 'zhenzhen',
  description: 'Zhenzhen · Nano Banana Pro 图像生成与编辑',
  eta: '1min',
  expectedDurationMs: 60000,
  defaultAspectRatio: '1:1',
  defaultResolution: '2K',
  aspectRatios: ZHENZHEN_NANO_BANANA_PRO_ASPECT_RATIOS.map((value) => ({ value, label: value })),
  resolutions: [
    { value: '1K', label: '1K' },
    { value: '2K', label: '2K' },
    { value: '4K', label: '4K' },
  ],
  pricing: createFixedResolutionPricing({
    currency: 'CNY',
    standardRates: {
      '1K': 0.27,
      '2K': 0.27,
      '4K': 0.27,
    },
  }),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: ZHENZHEN_NANO_BANANA_PRO_MODEL_ID,
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
