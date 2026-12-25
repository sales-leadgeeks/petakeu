import { readLogo } from './report-logo';
import { SECTION_TITLES, type ReportSection } from './report-sections';

import type { ReportBranding, ReportType } from '../types/report';
import type { ReportSectionType, ReportTemplate } from '../types/report-template';

/** What stands in a report, in which order, and on whose paper. Every writer follows it: visual PDF, plain PDF and Excel. */

export interface LayoutSection {
  kind: ReportSection;
  title: string;
  text?: string;
  /** Follows the signature. */
  annex?: true;
}

export interface ReportLayout {
  title: string;
  letterhead: { organization: string; address: string; logo: string } | null;
  sections: LayoutSection[];
  footer: string;
  signature: { heading: string; position: string; name: string; nip: string } | null;
}

export const DEFAULT_TITLE = 'Laporan Penerimaan Daerah';

const SECTIONS_BY_TYPE: Record<ReportType, readonly ReportSection[]> = {
  full: ['summary', 'map', 'regions', 'ranking', 'monthly', 'targets', 'missing'],
  'executive-summary': ['summary', 'map', 'ranking', 'monthly'],
  rankings: ['summary', 'ranking'],
  'monthly-breakdown': ['summary', 'monthly'],
  'target-achievement': ['summary', 'targets'],
  'missing-data': ['summary', 'missing'],
};

const KINDS: Record<ReportSectionType, ReportSection> = {
  'executive-summary': 'summary', 'heatmap-snapshot': 'map', regions: 'regions', 'top-10-rank': 'ranking', monthly: 'monthly', 'fiscal-gap-analysis': 'targets',
  missing: 'missing', 'custom-text': 'text',
};
/** The figures behind the report. */
const ANNEXES: readonly ReportSection[] = ['regions', 'missing'];

/** Logos stored before they were checked as a whole may be damaged. */
const soundLogo = (dataUri: string) => (dataUri && readLogo(dataUri) ? dataUri : '');

function longDate(day: Date): string {
  return day.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' });
}

export function layoutOfType(type: ReportType, branding: ReportBranding = {}): ReportLayout {
  const { organizationName = '', header = '', footer = '', signatureText = '' } = branding;
  const logo = soundLogo(branding.logo?.dataUri ?? '');
  return {
    title: DEFAULT_TITLE,
    letterhead: organizationName || header || logo ? { organization: organizationName, address: header, logo } : null,
    sections: SECTIONS_BY_TYPE[type].map((kind) => ({ kind, title: SECTION_TITLES[kind] })),
    footer,
    signature: signatureText ? { heading: 'Penandatangan Resmi', position: '', name: signatureText, nip: '' } : null,
  };
}

export function layoutOfTemplate({ layout, branding }: Pick<ReportTemplate, 'layout' | 'branding'>, today: Date = new Date()): ReportLayout {
  const logo = soundLogo(branding.logo);
  const { documentTitle, instansiName, address, footer, city, pejabatJabatan, pejabatName, pejabatNIP, includeAnnexes } = branding;
  const sections = layout.map((section): LayoutSection => ({ kind: KINDS[section.type], title: section.title, ...(section.type === 'custom-text' ? { text: section.text ?? '' } : {}) }));
  const annexes = includeAnnexes ? ANNEXES.filter((kind) => sections.every((section) => section.kind !== kind)) : [];
  return {
    title: documentTitle || DEFAULT_TITLE,
    letterhead: instansiName || address || logo ? { organization: instansiName, address, logo } : null,
    sections: [...sections, ...annexes.map((kind, index) => ({ kind, title: `Lampiran ${index + 1}: ${SECTION_TITLES[kind]}`, annex: true as const }))],
    footer,
    signature: pejabatName || pejabatJabatan
      ? { heading: [city, longDate(today)].filter(Boolean).join(', '), position: pejabatJabatan, name: pejabatName, nip: pejabatNIP }
      : null,
  };
}
