/**
 * Users & Roles — presentation locale (language + text direction) and the screen text.
 *
 * The screen locale follows the user's persisted UI language (`users.ui_language`), the same
 * session preference as the rest of the office. It is NOT inferred from the browser, organization
 * country, or a second store. The frontend renders `ui.text[...]`, `ui.direction` and `ui.locale`.
 *
 * `resolveUsersRolesPresentation(country)` remains the first-time registration/onboarding default
 * (IL → he). It must not drive the page after an explicit language exists.
 */

export type UsersRolesLocale = 'en' | 'he' | 'ru';
export type UsersRolesDirection = 'ltr' | 'rtl';

export type UsersRolesPresentation = { locale: UsersRolesLocale; direction: UsersRolesDirection };

/** Countries whose Users & Roles screen is Hebrew + RTL. Every other country stays English + LTR. */
const COUNTRY_PRESENTATION: Readonly<Record<string, UsersRolesPresentation>> = {
  IL: { locale: 'he', direction: 'rtl' },
};

const DEFAULT_PRESENTATION: UsersRolesPresentation = { locale: 'en', direction: 'ltr' };

export function resolveUsersRolesPresentation(countryCode: string | null | undefined): UsersRolesPresentation {
  const code = String(countryCode ?? '').trim().toUpperCase().slice(0, 2);
  return COUNTRY_PRESENTATION[code] ?? DEFAULT_PRESENTATION;
}

/** Users & Roles screen locale from the persisted UI language. Does not change OfficeUiLanguage. */
export function resolveUsersRolesLocale(persisted: string | null | undefined): UsersRolesLocale {
  const code = String(persisted ?? '').trim().toLowerCase();
  if (code === 'he' || code.startsWith('he-')) return 'he';
  if (code === 'ru' || code.startsWith('ru-')) return 'ru';
  return 'en';
}

function pickLocaleText(locale: UsersRolesLocale, text: { en: string; he: string; ru: string }): string {
  if (locale === 'he') return text.he;
  if (locale === 'ru') return text.ru;
  return text.en;
}

export type UsersRolesText = Record<string, string>;

const EN: UsersRolesText = {
  // page
  title: 'Users & Roles',
  lead: 'Your office team: who they are, which clients and areas they can open.',
  invite_member: 'Invite member',
  select_organization: 'Select an organization.',
  loading: 'Loading…',
  something_went_wrong: 'Something went wrong. Please try again.',
  // table
  name: 'Name',
  role: 'Role',
  clients: 'Clients',
  modules: 'Modules',
  start_date: 'Start date',
  status: 'Status',
  you: 'You',
  no_members: 'No team members yet.',
  actions: 'Actions',
  number_short: 'No.',
  owner_section: 'Owner',
  // row actions
  edit_details: 'Edit details',
  manage_clients: 'Clients',
  manage_modules: 'Modules',
  close_access: 'Close access',
  // invitations
  invitations: 'Invitations',
  email: 'Email',
  send_invitation: 'Send invitation',
  sending: 'Sending…',
  cancel: 'Cancel',
  resend: 'Resend',
  no_invitations: 'No pending invitations.',
  last_sent: 'Last sent',
  // edit details modal
  first_name: 'First name',
  last_name: 'Last name',
  phone: 'Phone',
  save: 'Save',
  saving: 'Saving…',
  close: 'Close',
  // clients modal
  client_access_label: 'Client access',
  all_clients: 'All clients',
  all_clients_hint: 'Every current client and every client you add later.',
  selected_clients: 'Selected clients',
  selected_clients_hint: 'Only the clients you tick below. New clients are not added automatically.',
  search_placeholder: 'Search by name or ID',
  selected_count: '{count} selected',
  clients_list_label: 'Clients',
  no_clients_found: 'No clients found.',
  catalog_truncated: 'Showing the first clients only. Use search to narrow the list.',
  // modules modal
  modules_intro: 'Choose which areas of the system this employee can open.',
  modules_list_label: 'Modules',
  no_modules_available: 'No modules are available for employees yet.',
  // close access modal
  close_access_intro:
    'This employee will no longer be able to sign in to the office. Their history, documents and past work stay exactly as they are.',
  closing: 'Closing…',
  staff_seats_title: 'Employee licenses',
  staff_seats_included: 'Included',
  staff_seats_additional: 'Additional',
  staff_seats_occupied: 'In use',
  staff_seats_available: 'Available',
  staff_seats_owner_note: 'The office owner is included in the base subscription.',
  staff_seats_current_rate: 'Current office rate',
  staff_seats_current_rate_note: 'Rate already agreed for additional seats granted to this office. It is not the price of a new purchase.',
  staff_seats_next_seat: 'New seat list price',
  staff_seats_next_seat_note: 'Platform Owner catalog price for buying another seat. A paid license is not created without confirmed payment.',
  staff_seats_add: 'Add Seat',
  staff_seats_buy_in_billing: 'Buy extra seats in Billing → Staff Licenses',
  staff_seats_checkout_unavailable: 'Payment is not available yet. A paid license is not created without confirmed payment.',
  staff_seats_qty: 'Quantity',
  staff_seats_unit: 'Unit (net)',
  staff_seats_net: 'Net',
  staff_seats_vat: 'VAT',
  staff_seats_total: 'Total',
  staff_seats_create_intent: 'Create Request',
  staff_seats_cancel_intent: 'Cancel unpaid request',
  staff_seats_pay: 'Pay',
};

const HE: UsersRolesText = {
  title: 'משתמשים והרשאות',
  lead: 'צוות המשרד שלכם: מי הם, ולאילו לקוחות ואזורים במערכת יש להם גישה.',
  invite_member: 'הזמנת משתמש',
  select_organization: 'יש לבחור ארגון.',
  loading: 'טוען…',
  something_went_wrong: 'משהו השתבש. נסו שוב.',
  name: 'שם',
  role: 'תפקיד',
  clients: 'לקוחות',
  modules: 'מודולים',
  start_date: 'תאריך התחלה',
  status: 'סטטוס',
  you: 'את/ה',
  no_members: 'עדיין אין חברי צוות.',
  actions: 'פעולות',
  number_short: 'מס׳',
  owner_section: 'בעלים',
  edit_details: 'עריכת פרטים',
  manage_clients: 'לקוחות',
  manage_modules: 'מודולים',
  close_access: 'סגירת גישה',
  invitations: 'הזמנות',
  email: 'אימייל',
  send_invitation: 'שליחת הזמנה',
  sending: 'שולח…',
  cancel: 'ביטול',
  resend: 'שליחה מחדש',
  no_invitations: 'אין הזמנות ממתינות.',
  last_sent: 'נשלח לאחרונה',
  first_name: 'שם פרטי',
  last_name: 'שם משפחה',
  phone: 'טלפון',
  save: 'שמירה',
  saving: 'שומר…',
  close: 'סגירה',
  client_access_label: 'גישה ללקוחות',
  all_clients: 'כל הלקוחות',
  all_clients_hint: 'כל הלקוחות הקיימים וכל לקוח שתוסיפו בהמשך.',
  selected_clients: 'לקוחות נבחרים',
  selected_clients_hint: 'רק הלקוחות שסימנתם למטה. לקוחות חדשים אינם נוספים אוטומטית.',
  search_placeholder: 'חיפוש לפי שם או מספר מזהה',
  selected_count: '{count} נבחרו',
  clients_list_label: 'לקוחות',
  no_clients_found: 'לא נמצאו לקוחות.',
  catalog_truncated: 'מוצגים הלקוחות הראשונים בלבד. השתמשו בחיפוש כדי לצמצם את הרשימה.',
  modules_intro: 'בחרו לאילו אזורים במערכת העובד יכול להיכנס.',
  modules_list_label: 'מודולים',
  no_modules_available: 'עדיין אין מודולים זמינים לעובדים.',
  close_access_intro:
    'העובד לא יוכל יותר להיכנס למשרד. ההיסטוריה, המסמכים והעבודה הקודמת נשארים בדיוק כפי שהם.',
  closing: 'סוגר…',
  staff_seats_title: 'רישיונות עובדים',
  staff_seats_included: 'כלולים',
  staff_seats_additional: 'נוספים',
  staff_seats_occupied: 'תפוסים',
  staff_seats_available: 'פנויים',
  staff_seats_owner_note: 'בעל המשרד כלול במנוי הבסיסי.',
  staff_seats_current_rate: 'תעריף המשרד הנוכחי',
  staff_seats_current_rate_note: 'התעריף שכבר הוסכם למקומות הנוספים שניתנו למשרד. זה אינו מחיר רכישת מקום חדש.',
  staff_seats_next_seat: 'מחיר מחירון למקום חדש',
  staff_seats_next_seat_note: 'מחיר המחירון של Platform Owner לרכישת מקום נוסף. רישיון בתשלום לא נוצר בלי תשלום מאושר.',
  staff_seats_add: 'הוספת מקום',
  staff_seats_buy_in_billing: 'רכישת מקומות נוספים בחיובים → רישיונות עובדים',
  staff_seats_checkout_unavailable: 'התשלום עדיין אינו זמין. רישיון בתשלום לא נוצר בלי תשלום מאושר.',
  staff_seats_qty: 'כמות',
  staff_seats_unit: 'מחיר יחידה (נטו)',
  staff_seats_net: 'נטו',
  staff_seats_vat: 'מע״מ',
  staff_seats_total: 'סה״כ',
  staff_seats_create_intent: 'יצירת בקשה',
  staff_seats_cancel_intent: 'ביטול בקשה ללא תשלום',
  staff_seats_pay: 'תשלום',
};

const RU: UsersRolesText = {
  title: 'Пользователи и права',
  lead: 'Команда офиса: кто они и к каким клиентам и разделам системы у них есть доступ.',
  invite_member: 'Пригласить участника',
  select_organization: 'Выберите организацию.',
  loading: 'Загрузка…',
  something_went_wrong: 'Что-то пошло не так. Попробуйте ещё раз.',
  name: 'Имя',
  role: 'Роль',
  clients: 'Клиенты',
  modules: 'Модули',
  start_date: 'Дата начала',
  status: 'Статус',
  you: 'Вы',
  no_members: 'Пока нет участников команды.',
  actions: 'Действия',
  number_short: '№',
  owner_section: 'Владелец',
  edit_details: 'Изменить данные',
  manage_clients: 'Клиенты',
  manage_modules: 'Модули',
  close_access: 'Закрыть доступ',
  invitations: 'Приглашения',
  email: 'Эл. почта',
  send_invitation: 'Отправить приглашение',
  sending: 'Отправка…',
  cancel: 'Отмена',
  resend: 'Отправить снова',
  no_invitations: 'Нет ожидающих приглашений.',
  last_sent: 'Последняя отправка',
  first_name: 'Имя',
  last_name: 'Фамилия',
  phone: 'Телефон',
  save: 'Сохранить',
  saving: 'Сохранение…',
  close: 'Закрыть',
  client_access_label: 'Доступ к клиентам',
  all_clients: 'Все клиенты',
  all_clients_hint: 'Все текущие клиенты и все клиенты, которых вы добавите позже.',
  selected_clients: 'Выбранные клиенты',
  selected_clients_hint: 'Только клиенты, отмеченные ниже. Новые клиенты не добавляются автоматически.',
  search_placeholder: 'Поиск по имени или идентификатору',
  selected_count: 'Выбрано: {count}',
  clients_list_label: 'Клиенты',
  no_clients_found: 'Клиенты не найдены.',
  catalog_truncated: 'Показаны только первые клиенты. Используйте поиск, чтобы сузить список.',
  modules_intro: 'Выберите, к каким разделам системы может входить этот сотрудник.',
  modules_list_label: 'Модули',
  no_modules_available: 'Для сотрудников пока нет доступных модулей.',
  close_access_intro:
    'Этот сотрудник больше не сможет войти в офис. История, документы и прошлые работы остаются без изменений.',
  closing: 'Закрытие…',
  staff_seats_title: 'Лицензии сотрудников',
  staff_seats_included: 'Включено',
  staff_seats_additional: 'Дополнительно',
  staff_seats_occupied: 'Занято',
  staff_seats_available: 'Доступно',
  staff_seats_owner_note: 'Владелец офиса включён в базовую подписку.',
  staff_seats_current_rate: 'Текущий тариф офиса',
  staff_seats_current_rate_note: 'Тариф, уже согласованный для дополнительных мест этого офиса. Это не цена новой покупки.',
  staff_seats_next_seat: 'Прайс нового места',
  staff_seats_next_seat_note: 'Каталожная цена Platform Owner за покупку ещё одного места. Платная лицензия не создаётся без подтверждённой оплаты.',
  staff_seats_add: 'Добавить место',
  staff_seats_buy_in_billing: 'Купить дополнительные места в Биллинг → Лицензии сотрудников',
  staff_seats_checkout_unavailable: 'Оплата пока недоступна. Платная лицензия не создаётся без подтверждённой оплаты.',
  staff_seats_qty: 'Количество',
  staff_seats_unit: 'Цена за единицу (нетто)',
  staff_seats_net: 'Нетто',
  staff_seats_vat: 'НДС',
  staff_seats_total: 'Итого',
  staff_seats_create_intent: 'Создать заявку',
  staff_seats_cancel_intent: 'Отменить неоплаченную заявку',
  staff_seats_pay: 'Оплатить',
};

export const USERS_ROLES_TEXT: Readonly<Record<UsersRolesLocale, UsersRolesText>> = { en: EN, he: HE, ru: RU };

export type UsersRolesUi = UsersRolesPresentation & { text: UsersRolesText };

export function buildUsersRolesUi(locale: UsersRolesLocale): UsersRolesUi {
  const presentation: UsersRolesPresentation = {
    locale,
    direction: locale === 'he' ? 'rtl' : 'ltr',
  };
  return { ...presentation, text: { ...USERS_ROLES_TEXT[presentation.locale] } };
}

/* ------------------------- Row / status labels (backend-owned) ------------------------- */

export function roleLabelFor(roleCode: string, locale: UsersRolesLocale): string {
  const code = String(roleCode ?? '').trim().toLowerCase();
  switch (code) {
    case 'owner':
      return pickLocaleText(locale, { en: 'Owner', he: 'בעלים', ru: 'Владелец' });
    case 'admin':
      return pickLocaleText(locale, { en: 'Administrator', he: 'מנהל', ru: 'Администратор' });
    case 'staff':
      return pickLocaleText(locale, { en: 'Employee', he: 'עובד', ru: 'Сотрудник' });
    case 'viewer':
      return pickLocaleText(locale, { en: 'Viewer', he: 'צופה', ru: 'Наблюдатель' });
    default:
      return pickLocaleText(locale, { en: 'Member', he: 'חבר צוות', ru: 'Участник' });
  }
}

export function memberStatusLabelFor(code: 'active' | 'invited' | 'access_closed', locale: UsersRolesLocale): string {
  if (code === 'active') return pickLocaleText(locale, { en: 'Active', he: 'פעיל', ru: 'Активен' });
  if (code === 'invited') return pickLocaleText(locale, { en: 'Invited', he: 'הוזמן', ru: 'Приглашён' });
  return pickLocaleText(locale, { en: 'Access closed', he: 'גישה סגורה', ru: 'Доступ закрыт' });
}

export function invitationStatusLabelFor(code: 'invited' | 'accepted' | 'expired' | 'cancelled', locale: UsersRolesLocale): string {
  if (code === 'invited') return pickLocaleText(locale, { en: 'Invited', he: 'הוזמן', ru: 'Приглашён' });
  if (code === 'accepted') return pickLocaleText(locale, { en: 'Accepted', he: 'התקבלה', ru: 'Принято' });
  if (code === 'expired') return pickLocaleText(locale, { en: 'Expired', he: 'פג תוקף', ru: 'Истекло' });
  return pickLocaleText(locale, { en: 'Cancelled', he: 'בוטלה', ru: 'Отменено' });
}

export function allClientsSummaryFor(locale: UsersRolesLocale): string {
  return pickLocaleText(locale, { en: 'All clients', he: 'כל הלקוחות', ru: 'Все клиенты' });
}

export function selectedClientsSummaryFor(count: number, locale: UsersRolesLocale): string {
  return pickLocaleText(locale, {
    en: `Selected clients · ${count}`,
    he: `לקוחות נבחרים · ${count}`,
    ru: `Выбранные клиенты · ${count}`,
  });
}

export function noAccessSummaryFor(locale: UsersRolesLocale): string {
  return pickLocaleText(locale, { en: 'No access', he: 'אין גישה', ru: 'Нет доступа' });
}

export function allOfficeModulesSummaryFor(locale: UsersRolesLocale): string {
  return pickLocaleText(locale, { en: 'All office modules', he: 'כל מודולי המשרד', ru: 'Все модули офиса' });
}

export function noModulesSummaryFor(locale: UsersRolesLocale): string {
  return pickLocaleText(locale, { en: 'No modules', he: 'אין מודולים', ru: 'Нет модулей' });
}

/** "Sent 2026-10-01 · 3×" — composed by the backend so the screen only renders it. */
export function invitationSentSummaryFor(
  params: { lastSentDate: string | null; sendCount: number },
  locale: UsersRolesLocale,
): string {
  const head = params.lastSentDate
    ? pickLocaleText(locale, {
        en: `Sent ${params.lastSentDate}`,
        he: `נשלח ${params.lastSentDate}`,
        ru: `Отправлено ${params.lastSentDate}`,
      })
    : '';
  const tail = params.sendCount > 1 ? ` · ${params.sendCount}×` : '';
  return `${head}${tail}`;
}

export function cancelInvitationConfirmFor(email: string, locale: UsersRolesLocale): string {
  return pickLocaleText(locale, {
    en: `Cancel the invitation for ${email}?`,
    he: `לבטל את ההזמנה עבור ${email}?`,
    ru: `Отменить приглашение для ${email}?`,
  });
}

/** Close-access blocker sentence. Counts come from the backend close-access blockers. */
export function closeAccessBlockedMessageFor(
  blockers: { handler_client_count: number; open_todo_count: number },
  locale: UsersRolesLocale,
): string | null {
  const clients = blockers.handler_client_count;
  const todos = blockers.open_todo_count;
  if (clients <= 0 && todos <= 0) return null;
  if (locale === 'he') {
    const parts: string[] = [];
    if (clients > 0) parts.push(clients === 1 ? 'לקוח אחד באחריות העובד' : `${clients} לקוחות באחריות העובד`);
    if (todos > 0) parts.push(todos === 1 ? 'משימה פתוחה אחת המשויכת לעובד' : `${todos} משימות פתוחות המשויכות לעובד`);
    return `לעובד עדיין יש ${parts.join(' ו')}. יש להעביר אותם לאחריות אחרת ואז לסגור את הגישה.`;
  }
  if (locale === 'ru') {
    const parts: string[] = [];
    if (clients > 0) parts.push(clients === 1 ? 'один клиент в ответственности сотрудника' : `${clients} клиентов в ответственности сотрудника`);
    if (todos > 0) parts.push(todos === 1 ? 'одна открытая задача, назначенная сотруднику' : `${todos} открытых задач, назначенных сотруднику`);
    return `У сотрудника ещё есть ${parts.join(' и ')}. Сначала передайте их другому ответственному, затем закройте доступ.`;
  }
  const parts: string[] = [];
  if (clients > 0) parts.push(`${clients} ${clients === 1 ? 'client' : 'clients'} handled by this employee`);
  if (todos > 0) parts.push(`${todos} open ${todos === 1 ? 'task' : 'tasks'} assigned to this employee`);
  return `This employee still has ${parts.join(' and ')}. Reassign them first, then close access.`;
}
