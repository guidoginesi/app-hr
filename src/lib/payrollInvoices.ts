// Reglas de facturas de monotributistas que usan tanto el server (recordatorios)
// como la pantalla del período. Sin dependencias de server: se importa desde el cliente.

/**
 * ¿Esta liquidación espera factura? No si el total a facturar es $0.
 *
 * Un total nulo (liquidación sin desglose cargado) se sigue tratando como
 * pendiente: ante la duda, se reclama, como antes.
 */
export function requiereFactura(totalAFacturar: number | null | undefined): boolean {
  return totalAFacturar == null || Number(totalAFacturar) > 0;
}

/**
 * Marca de una factura que la persona mandó por otro medio (mail, en mano) y que
 * se registró como recibida sin archivo. No hay nada que descargar.
 */
export const FACTURA_POR_OTRO_MEDIO = 'externa/enviada-por-otro-medio';
