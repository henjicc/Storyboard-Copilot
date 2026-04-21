import type { ImageModelDefinition } from '../../types';
import { createFixedResolutionPricing } from '@/features/canvas/pricing';

export const ZHENZHEN_GPT_IMAGE_2_MODEL_ID = 'zhenzhen/gpt-image-2';

export const imageModel: ImageModelDefinition = {
  id: ZHENZHEN_GPT_IMAGE_2_MODEL_ID,
  mediaType: 'image',
  displayName: 'GPT Image 2 (Zhenzhen)',
  providerId: 'zhenzhen',
  description: 'Zhenzhen · GPT Image 2 图像生成与编辑',
  eta: '1min',
  expectedDurationMs: 60000,
  defaultAspectRatio: '1:1',
  defaultResolution: 'auto',
  aspectRatios: [
    { value: '1:1', label: '1:1' },
    { value: '3:2', label: '3:2' },
    { value: '2:3', label: '2:3' },
  ],
  resolutions: [
    { value: 'auto', label: 'Auto' },
  ],
  pricing: createFixedResolutionPricing({
    currency: 'CNY',
    standardRates: {
      auto: 0.054,
    },
  }),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: ZHENZHEN_GPT_IMAGE_2_MODEL_ID,
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
