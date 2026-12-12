export type RegistrationSettings = {
  open: boolean;
  closesAt?: string;
  priceUnit: 'ATHLETE' | 'TEAM';
  priceTenge: number;
  recipient: string;
  qrData: string;
  agreement: string;
};
export const emptySettings = (): RegistrationSettings => ({
  open: false,
  priceUnit: 'ATHLETE',
  priceTenge: 0,
  recipient: '',
  qrData: '',
  agreement: '',
});
export type ApplicationRow = {
  id: string;
  categoryId: string;
  firstName: string;
  lastName: string;
  birthYear: number;
  gender: 'MALE' | 'FEMALE';
  entryId?: string;
};
export type Quote = {
  priceUnit: string;
  priceTenge: number;
  recipient: string;
  qrData: string;
  agreement: string;
  amountTenge: number;
  currency: string;
};
export type PaymentRequest = {
  id: string;
  status: 'REQUESTED' | 'CHECKING' | 'CONFIRMED' | 'CANCELLED';
  amountTenge: number;
  targetAmount: number;
  paidBefore: number;
  note: string;
  createdAt: string;
  conditions: Quote;
  receipts: { id: string; mime: string; createdAt: string }[];
};
export type CoachNotification = {
  id: string;
  applicationId: string;
  kind: string;
  message: string;
  data: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
  application: { clubName: string; tournament: { name: string } };
};
export type Application = {
  id: string;
  tournamentId: string;
  coachId: string | null;
  source: 'COACH' | 'ADMIN';
  coachName: string;
  clubName: string;
  status: string;
  paymentStatus: string;
  paymentNote: string;
  paymentRequests?: PaymentRequest[];
  payments?: { id: string; amountTenge: number; createdAt: string }[];
  hasPaymentReceipt?: boolean;
  paidAmount: number | null;
  revision: number;
  rows: ApplicationRow[];
  rowReviews?: Record<string, { status: string; note: string; createdAt: string }>;
  currentEntries?: {
    id: string;
    firstName: string;
    lastName: string;
    birthYear: number | null;
    gender: string | null;
    club: string;
    categoryId: string;
    categoryName: string;
    archivedAt: string | null;
  }[];
  conditions: Quote | null;
  responsibility: { signerName: string; acceptedAt: string; method: string; basis: string } | null;
  reviewNote: string;
  requests: { id: string; kind: string; description: string; status: string; resolution: string }[];
  tournament?: {
    name: string;
    status?: string;
    archivedAt?: string | null;
    startDate?: string;
    endDate?: string;
  };
};
export type CoachTournament = {
  registrationOpen?: boolean;
  publiclyVisible?: boolean;
  archivedAt?: string | null;
  startDate?: string;
  endDate?: string;
  city?: string;
  venue?: string;
  id: string;
  name: string;
  status: string;
  registrationSettings: RegistrationSettings | null;
  categories: {
    id: string;
    name: string;
    gender: string;
    birthYearFrom: number;
    birthYearTo: number;
  }[];
};
export function blankApplicationRow(): ApplicationRow {
  return {
    id: crypto.randomUUID(),
    categoryId: '',
    firstName: '',
    lastName: '',
    birthYear: 0,
    gender: 'MALE',
  };
}
export async function fileData(file: File, max = 5000000) {
  if (file.size > max) throw new Error('DOCUMENT_SIZE');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('DOCUMENT_INVALID'));
    reader.readAsDataURL(file);
  });
}
const messages: Record<string, [string, string]> = {
  EDIT_ACCEPTED_IN_ROSTER: [
    'Принятых участников исправляйте в разделе «Участники». Здесь можно дополнить ещё не принятый состав.',
    'Қабылданған қатысушыларды «Қатысушылар» бөлімінде түзетіңіз. Мұнда әлі қабылданбаған құрамды толықтыруға болады.',
  ],
  RESPONSIBILITY_REQUIRED: [
    'Подтвердите согласие и ответственность.',
    'Келісім мен жауапкершілікті растаңыз.',
  ],
  RESPONSIBILITY_BASIS_REQUIRED: [
    'Укажите основание подтверждения представителем: например, полученная бумажная заявка.',
    'Өкіл растауының негізін көрсетіңіз, мысалы алынған қағаз өтінім.',
  ],
  ROW_REVIEW_REQUIRED: [
    'Сначала устраните замечание по спортсмену и снимите отметку проверки.',
    'Алдымен спортшыға қатысты ескертуді түзетіп, тексеру белгісін алыңыз.',
  ],
  SUPPLEMENT_REQUEST_REQUIRED: [
    'Доплата доступна только по актуальному запросу администратора. Обновите заявку.',
    'Қосымша төлем тек әкімшінің өзекті сұрауы бойынша қолжетімді. Өтінімді жаңартыңыз.',
  ],
  SUPPLEMENT_NOT_REQUIRED: [
    'Запрос доплаты сейчас не требуется: проверьте статус и остаток.',
    'Қазір қосымша төлем сұрауы қажет емес: күйі мен қалдығын тексеріңіз.',
  ],
  PAYMENT_REQUEST_EXISTS: ['Уже есть действующий запрос оплаты.', 'Белсенді төлем сұрауы бар.'],
  PAYMENT_REQUEST_LOCKED: [
    'Запрос уже обработан. Обновите заявку.',
    'Сұрау өңделген. Өтінімді жаңартыңыз.',
  ],
  PAYMENT_REVIEW_PENDING: [
    'Сначала проверьте чек доплаты или верните его тренеру. До этого менять состав нельзя.',
    'Алдымен қосымша төлем түбіртегін тексеріңіз немесе жаттықтырушыға қайтарыңыз. Оған дейін құрамды өзгертуге болмайды.',
  ],
  NAME_REQUIRED: [
    'Заполните имя, фамилию и название команды: одни пробелы не допускаются.',
    'Атын, тегін және команда атауын толтырыңыз: тек бос орындар енгізуге болмайды.',
  ],
  COACH_SUBMISSION_OWNER_REQUIRED: [
    'Отправить заявку и подтвердить согласие должен сам тренер. Администратор может внести отдельную ручную заявку.',
    'Өтінімді жіберіп, келісімді жаттықтырушының өзі растауы керек. Әкімші бөлек қолмен өтінім енгізе алады.',
  ],
  PAYMENT_REFERENCE_REQUIRED: [
    'Укажите номер фактической банковской операции.',
    'Нақты банк операциясының нөмірін көрсетіңіз.',
  ],
  REGISTRATION_SETTINGS_INVALID: [
    'Проверьте стоимость, получателя, QR и текст соглашения.',
    'Құнын, алушыны, QR мен келісім мәтінін тексеріңіз.',
  ],
  APPLICATION_ROW_LOCKED: [
    'Эта строка уже принята либо больше недоступна. Обновите список.',
    'Бұл жол қабылданған немесе енді қолжетімсіз. Тізімді жаңартыңыз.',
  ],
  PHONE_NOT_VERIFIED: [
    'Сначала подтвердите номер телефона через SMS.',
    'Алдымен телефон нөмірін SMS арқылы растаңыз.',
  ],
  FORBIDDEN: ['Нет доступа к этим данным.', 'Бұл деректерге рұқсат жоқ.'],
  AUTH_REQUIRED: ['Войдите в аккаунт заново.', 'Аккаунтқа қайта кіріңіз.'],
  TOURNAMENT_READ_ONLY: [
    'Турнир завершён или находится в архиве.',
    'Турнир аяқталған немесе мұрағатта.',
  ],

  SMS_NOT_CONFIGURED: [
    'Сервис SMS ещё не подключён. Регистрация и восстановление по телефону пока недоступны.',
    'SMS қызметі әлі қосылмаған. Телефонмен тіркелу мен қалпына келтіру әзірге қолжетімсіз.',
  ],
  SMS_UNAVAILABLE: [
    'Не удалось отправить SMS. Повторите позже.',
    'SMS жіберу мүмкін болмады. Кейінірек қайталаңыз.',
  ],
  SMS_CODE_INVALID: [
    'Код неверный, использован или истёк. Запросите новый.',
    'Код қате, қолданылған немесе мерзімі өткен. Жаңасын сұраңыз.',
  ],
  SMS_CODE_INVALID_OR_UNAVAILABLE: [
    'Проверьте SMS-код или повторите отправку позже.',
    'SMS кодын тексеріңіз немесе кейінірек қайта жіберіңіз.',
  ],
  INVALID_CREDENTIALS: ['Неверный номер или пароль.', 'Нөмір немесе құпиясөз қате.'],
  PHONE_ALREADY_REGISTERED: [
    'Этот номер уже зарегистрирован. Войдите или восстановите пароль.',
    'Бұл нөмір тіркелген. Кіріңіз немесе құпиясөзді қалпына келтіріңіз.',
  ],
  INVALID_PHONE: [
    'Введите номер с кодом страны, например +7 7XX XXX XX XX.',
    'Ел кодымен нөмір енгізіңіз, мысалы +7 7XX XXX XX XX.',
  ],
  TRY_LATER: ['Слишком много попыток. Повторите позже.', 'Әрекет тым көп. Кейінірек қайталаңыз.'],
  APPLICATION_SUBMITTED_LOCKED: [
    'Заявка отправлена и закрыта для изменений. Отправьте запрос администратору.',
    'Өтінім жіберілген және өзгертуге жабық. Әкімшіге сұрау жіберіңіз.',
  ],
  APPLICATION_ALREADY_EXISTS: [
    'В этом турнире уже есть ваша заявка. Откройте её; дополнения отправляйте администратору.',
    'Бұл турнирде өтініміңіз бар. Оны ашыңыз; толықтыруларды әкімшіге жіберіңіз.',
  ],
  IDENTITY_REQUIRED: [
    'Сначала загрузите удостоверение в профиле.',
    'Алдымен профильге куәлігіңізді жүктеңіз.',
  ],
  PROFILE_AGREEMENT_REQUIRED: [
    'Сначала примите договор и ответственность за спортсменов в профиле.',
    'Алдымен профильде келісімді қабылдап, спортшылар үшін жауапкершілікті растаңыз.',
  ],
  PAYMENT_RECEIPT_REQUIRED: [
    'Оплатите заявку и приложите чек Kaspi перед отправкой.',
    'Өтінімді жібермес бұрын төлем жасап, Kaspi түбіртегін тіркеңіз.',
  ],
  PROFILE_REQUIRED: ['Сначала сохраните профиль.', 'Алдымен профильді сақтаңыз.'],
  DOCUMENT_SIZE: [
    'Максимальный размер файла — 5 МБ; QR — 400 КБ.',
    'Файл көлемі ең көбі 5 МБ; QR — 400 КБ.',
  ],
  DOCUMENT_INVALID: [
    'Допустимы JPEG, PNG, WebP или PDF; для QR — только изображение.',
    'JPEG, PNG, WebP немесе PDF рұқсат етілген; QR үшін тек сурет.',
  ],
  DOCUMENT_STORAGE_NOT_CONFIGURED: [
    'Защищённое хранилище документов ещё не настроено.',
    'Құжаттардың қорғалған қоймасы әлі бапталмаған.',
  ],
  VERSION_CONFLICT: [
    'Данные изменились. Обновите список и повторите.',
    'Деректер өзгерді. Тізімді жаңартып, қайталаңыз.',
  ],
  TERMS_CHANGED: [
    'Условия турнира изменились. Проверьте их заново.',
    'Турнир шарттары өзгерді. Оларды қайта тексеріңіз.',
  ],
  REGISTRATION_NOT_CONFIGURED: [
    'Администратор ещё не настроил оплату и соглашение.',
    'Әкімші төлем мен келісімді әлі баптамаған.',
  ],
  REGISTRATION_CLOSED: [
    'Приём заявок закрыт. Обратитесь к администратору.',
    'Өтінім қабылдау жабық. Әкімшіге хабарласыңыз.',
  ],
  PAID_SUBMITTED_APPLICATION_REQUIRED: [
    'Сначала нужны отправленная заявка, согласие и подтверждённая оплата.',
    'Алдымен жіберілген өтінім, келісім және расталған төлем қажет.',
  ],
  PAYMENT_ALREADY_USED: [
    'Этот платёж уже учтён в другой заявке.',
    'Бұл төлем басқа өтінімде ескерілген.',
  ],
  PAYMENT_AMOUNT_MISMATCH: [
    'Сумма не соответствует сохранённой стоимости заявки.',
    'Сома өтінімнің сақталған құнына сәйкес емес.',
  ],
  PAID_COMPOSITION_LOCKED: [
    'Количество оплаченных участников менять нельзя. Отправьте запрос администратору.',
    'Төленген қатысушылар санын өзгертуге болмайды. Әкімшіге сұрау жіберіңіз.',
  ],
  NO_SAFE_FIRST_ROUND_SLOT: [
    'Нет безопасного места первого круга. Заявка не включена в сетку; используйте другой согласованный вариант.',
    'Бірінші айналымда қауіпсіз орын жоқ. Өтінім торға қосылмады; басқа келісілген нұсқаны қолданыңыз.',
  ],
  IMPACT_CHANGED: [
    'Сетка изменилась. Повторите предпросмотр.',
    'Тор өзгерді. Алдын ала тексеруді қайталаңыз.',
  ],
  OFFLINE_RECONCILIATION_REQUIRED: [
    'Сначала синхронизируйте автономный журнал категории.',
    'Алдымен санаттың автономды журналын синхрондаңыз.',
  ],
  BIRTH_YEAR_OUT_OF_RANGE: [
    'Год рождения не соответствует категории.',
    'Туған жылы санатқа сәйкес емес.',
  ],
  GENDER_MISMATCH: ['Пол не соответствует категории.', 'Жынысы санатқа сәйкес емес.'],
  POSSIBLE_DUPLICATE: [
    'Возможен дубликат. Проверьте участника перед подтверждением.',
    'Қайталанған жазба болуы мүмкін. Растау алдында қатысушыны тексеріңіз.',
  ],
  DUPLICATE_ROWS: [
    'В заявке есть одинаковые строки участников. Проверьте состав.',
    'Өтінімде бірдей қатысушы жолдары бар. Құрамды тексеріңіз.',
  ],
  COMMAND_ID_REUSED: [
    'Сохранённая команда требует проверки. Не создавайте повторную заявку.',
    'Сақталған команданы тексеру қажет. Қайталама өтінім жасамаңыз.',
  ],
};
export function coachMessage(value: unknown, kk: boolean) {
  const code = value instanceof Error ? value.message : String(value);
  return messages[code]?.[kk ? 1 : 0] ?? code;
}
export function applicationStatus(status: string, kk: boolean) {
  return (
    (
      {
        DRAFT: ['Черновик', 'Жоба'],
        SUBMITTED: ['Отправлена · на проверке', 'Жіберілді · тексерілуде'],
        NEEDS_CHANGES: ['Нужны исправления', 'Түзету қажет'],
        ACCEPTED: ['Принята', 'Қабылданды'],
        CANCELLED: ['Отменена', 'Бас тартылған'],
        UNPAID: ['Не оплачено', 'Төленбеген'],
        CHECKING: ['Оплата проверяется', 'Төлем тексерілуде'],
        PAID: ['Оплата подтверждена', 'Төлем расталды'],
      } as Record<string, string[]>
    )[status]?.[kk ? 1 : 0] ?? status
  );
}
