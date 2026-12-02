/** Conversion constants. Internal units: inches, pounds (lbf), radians, psi. */
export const IN_PER_FT = 12;
export const MM_PER_IN = 25.4;
export const CM_PER_IN = 2.54;
export const M_PER_IN = 0.0254;
export const M_PER_FT = 0.3048;
export const LB_PER_KIP = 1000;
/** Newtons per pound-force. */
export const N_PER_LB = 4.4482216152605;
export const PSF_PER_PSI = 144;
/** psf per kPa (1 kPa = 1000 N/m^2). */
export const PSF_PER_KPA = 1000 / N_PER_LB / (1 / (M_PER_FT * M_PER_FT));
/** plf per kN/m (1 kN/m = 1000 N/m). */
export const PLF_PER_KNPM = (1000 / N_PER_LB) * M_PER_FT;
/** psi per MPa. */
export const PSI_PER_MPA = (1e6 / N_PER_LB) * (M_PER_IN * M_PER_IN);
