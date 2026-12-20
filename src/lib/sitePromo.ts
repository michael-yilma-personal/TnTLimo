/**
 * Site-wide promotion shown in the top banner and beside the Best of LA
 * booking button.
 *
 * The discount itself lives in Peek, which runs tour checkout: the code, the
 * 10% and the "Best of LA group tour only" restriction are all configured
 * there. This file only controls what the website advertises, so keep the two
 * in step, and set `enabled` to false when the code is switched off in Peek.
 */
export const SITE_PROMO = {
  enabled: true as boolean,
  code: "DIRECT10",
  percentOff: 10,
  tourName: "Best of LA group tour",
};
