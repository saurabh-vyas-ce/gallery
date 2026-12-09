import type { GalleryAPI } from './shared/types.ts';

declare global {
  interface Window {
    galleryAPI?: GalleryAPI;
  }
}

export {};
