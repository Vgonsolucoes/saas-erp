import * as bwip from 'bwip-js';
export const trackingBase = () => (process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://erp.vgon.com.br' : 'http://127.0.0.1:5001')).replace(/\/$/, '');
export const trackingQr = (url: string) => bwip.toBuffer({ bcid:'qrcode', text:url, scale:4, paddingwidth:4, paddingheight:4 });
