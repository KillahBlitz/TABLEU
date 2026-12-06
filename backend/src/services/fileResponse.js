import path from 'node:path';

const rasterTypes = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.avif', 'image/avif'],
  ['.bmp', 'image/bmp'], ['.ico', 'image/x-icon']
]);

// Uploaded documents must never become executable pages on the app's origin.
// Ignore the uploader's MIME declaration; only raster images may render inline.
export const setFileResponseHeaders = (res, filename, { download = false } = {}) => {
  const basename = path.basename(filename);
  const rasterType = rasterTypes.get(path.extname(basename).toLowerCase());
  res.set({
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "sandbox; default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  if (download || !rasterType) res.attachment(basename);
  res.type(rasterType || 'application/octet-stream');
};
