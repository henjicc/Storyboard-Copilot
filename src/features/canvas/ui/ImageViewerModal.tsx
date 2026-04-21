import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Info, RotateCcw, X } from 'lucide-react';
import { UI_CONTENT_OVERLAY_INSET_CLASS } from '@/components/ui/motion';
import { readImageInfo, type ImageInfoResult } from '@/commands/image';
import { useSettingsStore } from '@/stores/settingsStore';
import { resolveImageDisplayUrl } from '@/features/canvas/application/imageData';
import { useImageViewerTransform } from '../hooks/useImageViewerTransform';

export interface ImageViewerModalProps {
  open: boolean;
  imageUrl: string;
  imageList: string[];
  currentIndex: number;
  onClose: () => void;
  onNavigate: (direction: 'prev' | 'next') => void;
}

export function ImageViewerModal({
  open,
  imageUrl,
  imageList,
  currentIndex,
  onClose,
  onNavigate,
}: ImageViewerModalProps): JSX.Element | null {
  const { t, i18n } = useTranslation();
  const enableImageViewerInfoPanel = useSettingsStore((state) => state.enableImageViewerInfoPanel);
  const isInfoPanelCollapsed = useSettingsStore((state) => state.imageViewerInfoPanelCollapsed);
  const setImageViewerInfoPanelCollapsed = useSettingsStore(
    (state) => state.setImageViewerInfoPanelCollapsed
  );
  const viewerControlClass =
    'inline-flex h-10 items-center justify-center rounded-full border border-white/20 bg-black/60 px-4 text-sm text-white backdrop-blur-xl';
  const [isVisible, setIsVisible] = useState(false);
  const [overlayOpacity, setOverlayOpacity] = useState(0);
  const [displayImageUrl, setDisplayImageUrl] = useState('');
  const [imageInfo, setImageInfo] = useState<ImageInfoResult | null>(null);
  const [imageInfoStatus, setImageInfoStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const closeTimerRef = useRef<number | null>(null);

  const {
    containerRef,
    imageRef,
    scaleDisplayRef,
    viewerOpacity,
    resetView,
    handleImageMouseDown,
    handleContainerMouseMove,
    handleContainerMouseUp,
    handleImageMouseMove,
    handleImageLoad,
    isPointOnImageContent,
  } = useImageViewerTransform(open && isVisible);

  useEffect(() => {
    if (!isVisible) return;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [isVisible]);

  useEffect(() => {
    if (open) {
      if (imageUrl) {
        setDisplayImageUrl(resolveImageDisplayUrl(imageUrl));
      }
      setIsVisible(true);
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setOverlayOpacity(0);
      requestAnimationFrame(() => {
        setOverlayOpacity(1);
      });
      return;
    }
    if (!isVisible) return;
    setOverlayOpacity(0);
    closeTimerRef.current = window.setTimeout(() => {
      setIsVisible(false);
      setDisplayImageUrl('');
    }, 400);
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [open, isVisible]);

  useEffect(() => {
    if (!open || !imageUrl) {
      return;
    }
    setDisplayImageUrl(resolveImageDisplayUrl(imageUrl));
  }, [imageUrl, open]);

  useEffect(() => {
    if (!enableImageViewerInfoPanel) {
      setImageInfo(null);
      setImageInfoStatus('idle');
      return;
    }
    if (!open || !imageUrl) {
      return;
    }

    let cancelled = false;
    setImageInfoStatus('loading');
    setImageInfo(null);

    void readImageInfo(imageUrl)
      .then((result) => {
        if (cancelled) {
          return;
        }
        setImageInfo(result);
        setImageInfoStatus('ready');
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        console.error('Failed to read image info', error);
        setImageInfo(null);
        setImageInfoStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [enableImageViewerInfoPanel, imageUrl, open]);

  const byteFormatter = useMemo(
    () =>
      new Intl.NumberFormat(i18n.language.startsWith('zh') ? 'zh-CN' : 'en-US', {
        maximumFractionDigits: 1,
      }),
    [i18n.language]
  );

  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language.startsWith('zh') ? 'zh-CN' : 'en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    [i18n.language]
  );

  const infoRows = useMemo(() => {
    if (!imageInfo) {
      return [];
    }

    const safeHeight = Math.max(1, imageInfo.height);
    const approximateAspectRatio = (width: number, height: number): string => {
      const ratio = width / Math.max(1, height);
      const candidates: Array<[number, number]> = [];

      for (let left = 1; left <= 20; left += 1) {
        for (let right = 1; right <= 20; right += 1) {
          candidates.push([left, right]);
        }
      }

      let bestCandidate: [number, number] = [1, 1];
      let bestDelta = Number.POSITIVE_INFINITY;

      for (const [left, right] of candidates) {
        const candidateRatio = left / right;
        const delta = Math.abs(candidateRatio - ratio);
        if (delta < bestDelta) {
          bestDelta = delta;
          bestCandidate = [left, right];
        }
      }

      return `${bestCandidate[0]}:${bestCandidate[1]}`;
    };
    const formatBytes = (value: number): string => {
      if (value < 1024) {
        return `${value} B`;
      }
      if (value < 1024 * 1024) {
        return `${byteFormatter.format(value / 1024)} KB`;
      }
      if (value < 1024 * 1024 * 1024) {
        return `${byteFormatter.format(value / (1024 * 1024))} MB`;
      }
      return `${byteFormatter.format(value / (1024 * 1024 * 1024))} GB`;
    };
    const formatDate = (value: number | null): string =>
      typeof value === 'number' && Number.isFinite(value)
        ? dateFormatter.format(value)
        : t('viewer.unknown');

    return [
      { label: t('viewer.resolution'), value: `${imageInfo.width} x ${imageInfo.height} px` },
      { label: t('viewer.fileSize'), value: formatBytes(imageInfo.fileSizeBytes) },
      { label: t('viewer.aspectRatio'), value: approximateAspectRatio(imageInfo.width, safeHeight) },
      { label: t('viewer.createdAt'), value: formatDate(imageInfo.createdAt) },
    ];
  }, [byteFormatter, dateFormatter, imageInfo, t]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    resetView();
  }, [open, imageUrl, resetView]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        onNavigate('prev');
      } else if (e.key === 'ArrowRight') {
        onNavigate('next');
      } else if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'Tab' && enableImageViewerInfoPanel) {
        e.preventDefault();
        setImageViewerInfoPanelCollapsed(!isInfoPanelCollapsed);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    enableImageViewerInfoPanel,
    isInfoPanelCollapsed,
    onClose,
    onNavigate,
    open,
    setImageViewerInfoPanelCollapsed,
  ]);

  if (!isVisible) return null;

  return (
    <div
      className={`fixed ${UI_CONTENT_OVERLAY_INSET_CLASS} z-[100] overflow-hidden bg-black/90 backdrop-blur-lg`}
      style={{
        opacity: overlayOpacity,
        transition: 'opacity 400ms ease',
        pointerEvents: open ? 'auto' : 'none',
      }}
    >
      <div
        ref={containerRef}
        className="absolute inset-0 flex items-center justify-center overflow-hidden p-4"
        style={{ overscrollBehavior: 'contain' }}
        onMouseMove={handleContainerMouseMove}
        onMouseUp={handleContainerMouseUp}
        onMouseLeave={handleContainerMouseUp}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="relative">
          <img
            ref={imageRef}
            src={displayImageUrl}
            alt={t('viewer.imageAlt', '图片')}
            className="select-none transition-opacity duration-300"
            style={{
              opacity: viewerOpacity * overlayOpacity,
              transformOrigin: 'center',
              width: '95vw',
              height: '95vh',
              objectFit: 'contain',
            }}
            onLoad={handleImageLoad}
            onMouseDown={handleImageMouseDown}
            onMouseMove={handleImageMouseMove}
            onClick={(e) => {
              if (isPointOnImageContent(e.clientX, e.clientY)) {
                e.stopPropagation();
              } else {
                onClose();
              }
            }}
            draggable={false}
          />
        </div>

        {enableImageViewerInfoPanel && (
          <div className="absolute left-5 top-5 flex max-w-[min(420px,calc(100vw-40px))] items-start gap-2">
            <button
              type="button"
              onClick={() => setImageViewerInfoPanelCollapsed(!isInfoPanelCollapsed)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white shadow-[0_10px_30px_rgba(0,0,0,0.35)] backdrop-blur-xl transition-colors hover:bg-black/70"
              title={t('viewer.toggleInfo')}
            >
              <Info className="h-4 w-4" />
            </button>

            <div
              className={`overflow-hidden rounded-xl border border-white/12 bg-black/45 text-white shadow-[0_12px_36px_rgba(0,0,0,0.34)] backdrop-blur-md transition-opacity duration-200 ${
                isInfoPanelCollapsed
                  ? 'pointer-events-none opacity-0'
                  : 'opacity-100'
              }`}
              aria-hidden={isInfoPanelCollapsed}
            >
              <div className="px-3 py-2.5">
                {imageInfoStatus === 'loading' && (
                  <p className="text-xs leading-5 text-white/68">{t('viewer.infoLoading')}</p>
                )}

                {imageInfoStatus === 'error' && (
                  <p className="text-xs leading-5 text-white/68">{t('viewer.infoUnavailable')}</p>
                )}

                {imageInfoStatus === 'ready' && (
                  <div className="space-y-1 text-xs leading-5">
                    {infoRows.map((item) => (
                      <p key={item.label} className="break-words text-white/86">
                        <span className="mr-2 text-white/48">{item.label}</span>
                        <span>{item.value}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="absolute bottom-8 left-1/2 flex -translate-x-1/2 flex-col items-center gap-3">
          {imageList.length > 1 && (
            <div className="flex items-center gap-3">
              <button
                onClick={() => onNavigate('prev')}
                disabled={currentIndex <= 0}
                className="rounded-full bg-zinc-800/80 p-2 text-white backdrop-blur-sm transition-all duration-200 hover:bg-zinc-700/80 disabled:cursor-not-allowed disabled:opacity-50"
                title={t('viewer.prev', '上一张')}
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                onClick={() => onNavigate('next')}
                disabled={currentIndex >= imageList.length - 1}
                className="rounded-full bg-zinc-800/80 p-2 text-white backdrop-blur-sm transition-all duration-200 hover:bg-zinc-700/80 disabled:cursor-not-allowed disabled:opacity-50"
                title={t('viewer.next', '下一张')}
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-4">
            {imageList.length > 1 && (
              <div className={viewerControlClass}>
                {currentIndex + 1} / {imageList.length}
              </div>
            )}
            <div
              ref={scaleDisplayRef}
              className={`${viewerControlClass} min-w-[74px]`}
            >
              100%
            </div>
            <button
              onClick={resetView}
              className={`${viewerControlClass} transition-colors hover:bg-white/10`}
              title={t('viewer.reset', '重置视图')}
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <button
              onClick={onClose}
              className={`${viewerControlClass} transition-colors hover:bg-white/10`}
              title={t('common.close', '关闭')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
