import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, requirePayrollViewer } from '@/lib/checkAuth';
import { getSupabaseServer } from '@/lib/supabaseServer';
import { applyAdvancesToPeriod } from '@/lib/payrollAdvances';
import { buildPeriodKey, formatPayrollPeriodLabel, resolvePeriodMonth, type PayrollPeriodType, primerDiaDelPeriodo, entraEnLaPlanilla } from '@/lib/payrollPeriods';

const CreatePeriodSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12).optional(),
  period_type: z.enum(['MONTHLY', 'SAC_2']).default('MONTHLY'),
});

// GET /api/admin/payroll/periods - List all periods with settlement counts
export async function GET() {
  try {
    // Lectura: Administración también entra. Escribir sigue siendo de admin.
    const auth = await requirePayrollViewer();
    if (!auth?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getSupabaseServer();

    const { data: periods, error } = await supabase
      .from('payroll_periods')
      .select('*')
      .order('year', { ascending: false })
      .order('month', { ascending: false })
      .order('period_type', { ascending: true });

    if (error) {
      console.error('Error fetching payroll periods:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const periodsWithCounts = await Promise.all(
      (periods || []).map(async (period) => {
        const { data: settlements } = await supabase
          .from('payroll_employee_settlements')
          .select('status')
          .eq('period_id', period.id);

        const counts = {
          total: settlements?.length || 0,
          draft: settlements?.filter((s) => s.status === 'DRAFT').length || 0,
          ready_to_send: settlements?.filter((s) => s.status === 'READY_TO_SEND').length || 0,
          sent: settlements?.filter((s) => s.status === 'SENT').length || 0,
        };

        return { ...period, settlement_counts: counts };
      })
    );

    return NextResponse.json({ periods: periodsWithCounts });
  } catch (error: any) {
    console.error('Error in GET /api/admin/payroll/periods:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// POST /api/admin/payroll/periods - Create a new period with auto-generated settlements
export async function POST(req: NextRequest) {
  try {
    const { isAdmin, user } = await requireAdmin();
    if (!isAdmin || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const parsed = CreatePeriodSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues.map((e) => e.message).join(', ') },
        { status: 400 }
      );
    }

    const { year, period_type: periodTypeRaw } = parsed.data;
    const period_type = periodTypeRaw as PayrollPeriodType;

    if (period_type === 'MONTHLY' && !parsed.data.month) {
      return NextResponse.json(
        { error: 'El mes es obligatorio para liquidaciones mensuales' },
        { status: 400 }
      );
    }

    const month = resolvePeriodMonth(period_type, parsed.data.month);
    const period_key = buildPeriodKey(year, period_type, month);
    const periodLabel = formatPayrollPeriodLabel(year, month, period_type);

    const supabase = getSupabaseServer();

    // Check for duplicate period
    const { data: existing } = await supabase
      .from('payroll_periods')
      .select('id')
      .eq('period_key', period_key)
      .maybeSingle();

    if (existing) {
      return NextResponse.json(
        { error: `Ya existe un período para ${periodLabel}` },
        { status: 400 }
      );
    }

    // Create the period
    const { data: period, error: periodError } = await supabase
      .from('payroll_periods')
      .insert({
        year,
        month,
        period_type,
        period_key,
        status: 'DRAFT',
        created_by: user.id,
      })
      .select()
      .single();

    if (periodError) {
      console.error('Error creating payroll period:', periodError);
      return NextResponse.json({ error: periodError.message }, { status: 500 });
    }

    // Se liquida a quien trabajó el período, no a quien está activo hoy.
    //
    // Antes esto era `.eq('status', 'active')`, y por eso alguien que trabajó
    // el mes y se dio de baja antes de que se generara la liquidación se
    // quedaba sin ella. Estuvo cerca de pasar: Ruben Mavarez trabajó 8 días de
    // septiembre, el período se generó el 28/09 y su baja se cargó el 29. Con
    // un día de diferencia se quedaba sin cobrar lo que ya había trabajado.
    //
    // Pero no toda baja del período entra: ver entraEnLaPlanilla (quien es de
    // relación de dependencia cobra todo en su liquidación final, y el SAC de un
    // monotributista que se fue no va por planilla).
    const desde = primerDiaDelPeriodo(year, period_type, month);
    const { data: candidatos, error: empError } = await supabase
      .from('employees')
      .select('id, employment_type, personal_email, work_email, status, termination_date')
      .or(`status.eq.active,and(status.eq.terminated,termination_date.gte.${desde})`);
    const employees = (candidatos ?? []).filter((emp) =>
      entraEnLaPlanilla(emp, { year, month, period_type }),
    );

    if (empError) {
      console.error('Error fetching employees:', empError);
      return NextResponse.json({ error: empError.message }, { status: 500 });
    }

    if (!employees || employees.length === 0) {
      return NextResponse.json({ period, settlement_count: 0 }, { status: 201 });
    }

    // Bulk insert all settlements in one round-trip
    const settlementsToInsert = employees.map((emp) => ({
      period_id: period.id,
      employee_id: emp.id,
      contract_type_snapshot: emp.employment_type === 'dependency' ? 'RELACION_DEPENDENCIA' : 'MONOTRIBUTO',
      currency: 'ARS',
      status: 'DRAFT',
      // A quien ya se fue se le escribe al mail personal: el de trabajo es el
      // que se da de baja cuando alguien se va, y ésta es justo la liquidación
      // que tiene que recibir sí o sí.
      email_to:
        emp.status === 'terminated'
          ? emp.personal_email?.trim() || emp.work_email?.trim() || null
          : emp.work_email?.trim() || emp.personal_email?.trim() || null,
    }));

    const { data: createdSettlements, error: settError } = await supabase
      .from('payroll_employee_settlements')
      .insert(settlementsToInsert)
      .select('id, contract_type_snapshot');

    if (settError || !createdSettlements) {
      console.error('Error bulk-creating settlements:', settError);
      return NextResponse.json({ error: settError?.message || 'Error al crear liquidaciones' }, { status: 500 });
    }

    const monotributoIds = createdSettlements
      .filter((s) => s.contract_type_snapshot === 'MONOTRIBUTO')
      .map((s) => s.id);

    const relDepIds = createdSettlements
      .filter((s) => s.contract_type_snapshot === 'RELACION_DEPENDENCIA')
      .map((s) => s.id);

    // Bulk insert breakdowns and payslips in parallel (2 round-trips total)
    const inserts: PromiseLike<unknown>[] = [];

    if (monotributoIds.length > 0) {
      inserts.push(
        supabase.from('payroll_monotributo_breakdown').insert(
          monotributoIds.map((id) => ({
            settlement_id: id,
            sueldo: 0,
            monotributo: 0,
            reintegro_internet: 0,
            reintegro_extraordinario: 0,
            plus_vacacional: 0,
            total_a_facturar: 0,
          }))
        ).then()
      );
    }

    if (relDepIds.length > 0) {
      inserts.push(
        supabase.from('payroll_payslips').insert(
          relDepIds.map((id) => ({
            settlement_id: id,
            pdf_storage_path: null,
            pdf_filename: null,
            pdf_uploaded_at: null,
            pdf_uploaded_by: null,
          }))
        ).then()
      );
    }

    await Promise.all(inserts);

    // Fase 3: aplicar adelantos pendientes de este mes al recién creado período
    try {
      await applyAdvancesToPeriod(supabase, period);
    } catch (e) {
      console.error('[Payroll] applyAdvancesToPeriod on create failed:', e);
    }

    return NextResponse.json(
      { period, settlement_count: createdSettlements.length },
      { status: 201 }
    );
  } catch (error: any) {
    console.error('Error in POST /api/admin/payroll/periods:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
