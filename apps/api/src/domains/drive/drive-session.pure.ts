/**
 * Drive chrome on the session aggregate. UI renders this block; it does not decide visibility.
 */

export type DriveChromeLocale = 'en' | 'he';

export type DriveChromeModel = {
  visible: boolean;
  label: string;
  download_label: string;
  close_label: string;
  instruction: string;
  download_error: string;
  installer_available: boolean;
  installer_file_name: string;
};

export function driveChromeLocale(uiLanguage: string | null | undefined): DriveChromeLocale {
  return String(uiLanguage ?? '').toLowerCase().startsWith('he') ? 'he' : 'en';
}

export function canShowNodexProDrive(input: {
  hasDocumentsRead: boolean;
  hasActiveOrganization: boolean;
  shellProfile: string | null | undefined;
}): boolean {
  if (!input.hasDocumentsRead) return false;
  if (!input.hasActiveOrganization) return false;
  if (input.shellProfile === 'closed') return false;
  return true;
}

export function buildDriveChrome(input: {
  visible: boolean;
  locale: DriveChromeLocale;
  installerAvailable: boolean;
}): DriveChromeModel {
  const he = input.locale === 'he';
  return {
    visible: input.visible,
    label: 'NodexPro Drive',
    download_label: he ? 'הורדת ההתקנה' : 'Download installer',
    close_label: he ? 'סגירה' : 'Close',
    instruction: he
      ? 'התקינו את NodexPro Drive פעם אחת. לאחר ההתחברות הוא יופיע בסייר Windows ובחלונות בחירת קבצים. המסמכים מגיעים מ-NodexPro לפי ההרשאות הקיימות.'
      : 'Install NodexPro Drive once. After sign-in it appears in Windows Explorer and file pickers. Documents come from NodexPro using your existing office permissions.',
    download_error: he ? 'לא ניתן להוריד את ההתקנה כעת.' : 'The installer could not be downloaded.',
    installer_available: input.visible && input.installerAvailable,
    installer_file_name: 'NodexProDriveSetup.zip',
  };
}
