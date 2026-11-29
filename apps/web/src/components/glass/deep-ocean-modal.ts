import '../../styles/nx-deep-ocean-modal.css';

/** Opt-in overlay class. Visual source: Client Folder Modal (`nx-workspace-modal-premium.css`). */
export const DEEP_OCEAN_OVERLAY_CLASS = 'nx-deep-ocean-overlay';

/** Opt-in dialog class for `.nx-modal`. Never add to `.nx-workspace-modal`. */
export const DEEP_OCEAN_MODAL_CLASS = 'nx-deep-ocean-modal';

export function withDeepOceanOverlayClass(baseClass = 'nx-modal-overlay'): string {
  return `${baseClass} ${DEEP_OCEAN_OVERLAY_CLASS}`.trim();
}

export function withDeepOceanModalClass(baseClass = 'nx-modal'): string {
  return `${baseClass} ${DEEP_OCEAN_MODAL_CLASS}`.trim();
}
