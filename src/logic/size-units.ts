// Resource limits as plain numbers (docs/processes.md): memory and tmp in bytes, at least 1 MiB; cpu in cores;
// processes a count. A size field is a number and a unit: input is rounded to 2 decimals in its unit and converted to
// whole bytes; a stored value shows in the largest unit that keeps at most 2 decimals and converts back to the same
// bytes. An empty field is no limit.
export const sizeUnits = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const;
export type SizeUnit = typeof sizeUnits[number];
const factor: Record<SizeUnit, number> = {B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4};
export const MIN_SIZE = 1048576;

const round2 = (n: number) => Math.round(n * 100) / 100;
const text = (n: number) => String(round2(n));

export function parseSize(input: string, unit: SizeUnit): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(trimmed)) return NaN;
  return Math.round(round2(Number(trimmed)) * factor[unit]);
}

export function formatSize(bytes: number): {text: string; unit: SizeUnit} {
  for (const unit of [...sizeUnits].reverse()) {
    const shown = round2(bytes / factor[unit]);
    if (shown > 0 && Math.round(shown * factor[unit]) === bytes) return {text: text(shown), unit};
  }
  return {text: String(bytes), unit: 'B'};
}

export type SizeField = {text: string; unit: SizeUnit};
export type LimitsForm = {memory: SizeField; tmp: SizeField; cpu: string; processes: string};
export type Limits = {memory?: number; cpu?: number; processes?: number; tmp?: number};

export function limitsForm(limits: Limits | null | undefined): LimitsForm {
  const size = (bytes?: number): SizeField => typeof bytes === 'number' ? formatSize(bytes) : {text: '', unit: 'MiB'};
  return {memory: size(limits?.memory ?? undefined), tmp: size(limits?.tmp ?? undefined),
    cpu: typeof limits?.cpu === 'number' ? String(limits.cpu) : '', processes: typeof limits?.processes === 'number' ? String(limits.processes) : ''};
}

export function limitsValue(form: LimitsForm): {ok: true; value: Limits} | {ok: false; errors: Partial<Record<keyof LimitsForm, string>>} {
  const value: Limits = {};
  const errors: Partial<Record<keyof LimitsForm, string>> = {};
  for (const field of ['memory', 'tmp'] as const) {
    const bytes = parseSize(form[field].text, form[field].unit);
    if (bytes === null) continue;
    if (Number.isNaN(bytes)) errors[field] = 'Enter a number.';
    else if (bytes < MIN_SIZE) errors[field] = 'At least 1 MiB.';
    else value[field] = bytes;
  }
  if (form.cpu.trim()) {
    const cpu = Number(form.cpu.trim());
    if (!Number.isFinite(cpu) || cpu <= 0) errors.cpu = 'Enter a number of cores above 0.'; else value.cpu = cpu;
  }
  if (form.processes.trim()) {
    const processes = Number(form.processes.trim());
    if (!Number.isInteger(processes) || processes < 1) errors.processes = 'Enter a whole number of at least 1.'; else value.processes = processes;
  }
  return Object.keys(errors).length ? {ok: false, errors} : {ok: true, value};
}
