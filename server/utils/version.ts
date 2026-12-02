import pkg from '../../package.json' with { type: 'json' }

/** Single source of truth: package.json. */
export const PULSE_VERSION: string = pkg.version
