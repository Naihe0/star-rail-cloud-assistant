// Use the same compressed screenshot that the observer collects. Load the
// decoder only when an observation actually needs pixels.
export async function decodeTrainingJpeg(jpeg) {
  const { default: codec } = await import('jpeg-js');
  return codec.decode(jpeg, {
    useTArray: true,
    formatAsRGBA: true,
    maxResolutionInMP: 16,
    maxMemoryUsageInMB: 256,
  });
}
