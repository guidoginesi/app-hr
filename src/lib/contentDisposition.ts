/**
 * Arma el header Content-Disposition para una descarga.
 *
 * Un header HTTP sólo admite caracteres de un byte: con un nombre como
 * "liquidaciones_SAC_2_—_Diciembre_2026.xlsx" (la raya del período de aguinaldo)
 * `new NextResponse` tira "Cannot convert argument to a ByteString" y la descarga
 * devuelve 500. Lo mismo pasa con nombres de archivo subidos con tildes o ñ.
 *
 * Por eso va un `filename` en ASCII como respaldo y el nombre real en
 * `filename*` (RFC 5987), que los navegadores prefieren cuando está.
 */
export function contentDisposition(filename: string, type: 'attachment' | 'inline' = 'attachment'): string {
  const ascii = filename
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // tildes y diéresis afuera: "Ñ" → "N", "é" → "e"
    .replace(/[\u2013\u2014]/g, '-') // rayas → guion
    .replace(/[^\x20-\x7e]/g, '_') // cualquier otro no ASCII
    .replace(/["\\]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
