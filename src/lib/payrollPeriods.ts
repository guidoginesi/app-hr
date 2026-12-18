export type PayrollPeriodType = 'MONTHLY' | 'SAC_1' | 'SAC_2';

export const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
] as const;

/** Opciones para crear nuevos períodos (SAC 1 ya no se usa). */
export const PAYROLL_PERIOD_TYPE_OPTIONS: {
  value: Exclude<PayrollPeriodType, 'SAC_1'>;
  label: string;
  description: string;
}[] = [
  {
    value: 'MONTHLY',
    label: 'Liquidación mensual',
    description: 'Sueldo habitual del mes',
  },
  {
    value: 'SAC_2',
    label: 'SAC 2',
    description: 'Sueldo Anual Complementario — 2do semestre (Jul–Dic)',
  },
];

export function resolvePeriodMonth(periodType: PayrollPeriodType, month?: number): number {
  if (periodType === 'SAC_1') return 6;
  if (periodType === 'SAC_2') return 12;
  return month ?? 1;
}

export function buildPeriodKey(year: number, periodType: PayrollPeriodType, month?: number): string {
  if (periodType === 'SAC_1') return `${year}-SAC1`;
  if (periodType === 'SAC_2') return `${year}-SAC2`;
  const m = resolvePeriodMonth('MONTHLY', month);
  return `${year}-${String(m).padStart(2, '0')}`;
}

/**
 * El primer día que cubre el período. Sirve para saber quién hay que liquidar.
 *
 * Al crear un período se armaban las liquidaciones de los empleados **activos
 * hoy**, y eso deja afuera a quien trabajó el mes y se fue antes de que se
 * generara. Lo correcto es mirar el período: si la baja es igual o posterior a
 * este día, esa persona trabajó parte de lo que se está liquidando.
 *
 * El SAC arranca en el semestre: quien se fue en septiembre tiene derecho a la
 * parte proporcional del SAC 2, no a nada.
 */
export function primerDiaDelPeriodo(
  year: number,
  periodType: PayrollPeriodType,
  month: number,
): string {
  if (periodType === 'SAC_1') return `${year}-01-01`;
  if (periodType === 'SAC_2') return `${year}-07-01`;
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

/** El último día que cubre el período (YYYY-MM-DD). */
export function ultimoDiaDelPeriodo(year: number, periodType: PayrollPeriodType, month: number): string {
  if (periodType === 'SAC_1') return `${year}-06-30`;
  if (periodType === 'SAC_2') return `${year}-12-31`;
  const ultimo = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(ultimo).padStart(2, '0')}`;
}

/**
 * ¿Esta persona entra en la planilla del período?
 *
 * Activos, siempre. Quien se dio de baja después de que terminó el período,
 * también: lo trabajó entero. El problema eran las bajas DENTRO del período:
 * entraban todas, y el SAC 2 de 2026 salió con nueve personas que ya habían
 * cobrado todo en su liquidación final.
 *
 * - Relación de dependencia: nunca. El mes y el aguinaldo proporcional van en la
 *   liquidación final que arma el estudio.
 * - Monotributo: sólo en el período mensual del mes en que se fue, que es lo que
 *   factura (el caso de Ruben Mavarez: 8 días de septiembre). En el aguinaldo, no.
 *
 * Decidido por Guido el 18/12/2026.
 */
export function entraEnLaPlanilla(
  emp: { status: string | null; employment_type: string | null; termination_date: string | null },
  period: { year: number; month: number; period_type: PayrollPeriodType },
): boolean {
  if (emp.status === 'active') return true;
  if (emp.status !== 'terminated' || !emp.termination_date) return false;

  const desde = primerDiaDelPeriodo(period.year, period.period_type, period.month);
  const hasta = ultimoDiaDelPeriodo(period.year, period.period_type, period.month);
  if (emp.termination_date < desde) return false;
  if (emp.termination_date > hasta) return true;

  return emp.employment_type !== 'dependency' && period.period_type === 'MONTHLY';
}

export function formatPayrollPeriodLabel(
  year: number,
  month: number,
  periodType: PayrollPeriodType = 'MONTHLY'
): string {
  const monthName = MONTH_NAMES[month - 1] ?? String(month);
  if (periodType === 'SAC_1') return `SAC 1 — ${monthName} ${year}`;
  if (periodType === 'SAC_2') return `SAC 2 — ${monthName} ${year}`;
  return `${monthName} ${year}`;
}

export function formatPayrollPeriodLabelFromKey(period: {
  year: number;
  month: number;
  period_type?: PayrollPeriodType | null;
}): string {
  return formatPayrollPeriodLabel(
    period.year,
    period.month,
    period.period_type ?? 'MONTHLY'
  );
}

export function periodTypeBadge(periodType: PayrollPeriodType): string | null {
  if (periodType === 'SAC_1') return 'SAC 1';
  if (periodType === 'SAC_2') return 'SAC 2';
  return null;
}
