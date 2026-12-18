import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, requirePayrollViewer } from '@/lib/checkAuth';
import { getSupabaseServer } from '@/lib/supabaseServer';
import * as XLSX from 'xlsx';
import { formatPayrollPeriodLabelFromKey, type PayrollPeriodType } from '@/lib/payrollPeriods';
import { contentDisposition } from '@/lib/contentDisposition';

type RouteContext = { params: Promise<{ id: string }> };

// GET /api/admin/payroll/periods/[id]/export-excel - Export settlements as xlsx
export async function GET(_req: NextRequest, context: RouteContext) {
  try {
    // Lectura: Administración también entra. Escribir sigue siendo de admin.
    const auth = await requirePayrollViewer();
    if (!auth?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const supabase = getSupabaseServer();

    const { data: period, error: periodError } = await supabase
      .from('payroll_periods')
      .select('year, month, period_type')
      .eq('id', id)
      .single();

    if (periodError || !period) {
      return NextResponse.json({ error: 'Período no encontrado' }, { status: 404 });
    }

    // Solo exportar Monotributo
    const { data: settlements, error: settError } = await supabase
      .from('payroll_settlements_with_details')
      .select('*')
      .eq('period_id', id)
      .eq('contract_type_snapshot', 'MONOTRIBUTO')
      .order('first_name', { ascending: true });

    if (settError) {
      return NextResponse.json({ error: settError.message }, { status: 500 });
    }

    const rows = (settlements || [])
      .filter((s: any) => s.contract_type_snapshot === 'MONOTRIBUTO')
      .map((s: any) => ({
      'ID (no editar)': s.id,
      'Empleado': `${s.first_name ?? ''} ${s.last_name ?? ''}`.trim(),
      'Email': s.email_to ?? '',
      'Sueldo': s.sueldo ?? 0,
      'Monotributo': s.monotributo ?? 0,
      'Reintegro Internet': s.reintegro_internet ?? 0,
      'Reintegro Extra': s.reintegro_extraordinario ?? 0,
      'Plus Vacacional': s.plus_vacacional ?? 0,
      'Bonificacion Anual': s.bonificacion_anual ?? 0,
      'Aguinaldo': s.aguinaldo ?? 0,
      'Adelanto Sueldo': s.adelanto_sueldo ?? 0,
      'Total a Facturar': s.total_a_facturar ?? 0,
      'Estado': s.status,
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 38 }, { wch: 28 }, { wch: 30 },
      { wch: 14 }, { wch: 14 }, { wch: 18 },
      { wch: 16 }, { wch: 16 }, { wch: 18 },
      { wch: 14 }, { wch: 16 }, { wch: 18 },
      { wch: 14 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Liquidaciones');

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const periodLabel = formatPayrollPeriodLabelFromKey({
      year: period.year,
      month: period.month,
      period_type: (period.period_type as PayrollPeriodType | null) ?? 'MONTHLY',
    }).replace(/\s+/g, '_');

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': contentDisposition(`liquidaciones_${periodLabel}.xlsx`),
        'Cache-Control': 'private, no-cache',
      },
    });
  } catch (error: any) {
    console.error('Error in GET /api/admin/payroll/periods/[id]/export-excel:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
