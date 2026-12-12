// Screen index and presenter notes for the standalone prototype site.
// Every text is [English, Russian, Kazakh]. English is the source locale.
// Numbers match the screen table in docs/UX.md.

export const groups = [
  {
    id: 'exec',
    title: [
      'Leadership: a decision in three taps',
      'Руководство: решение в три касания',
      'Басшылық: үш түртумен шешім',
    ],
  },
  {
    id: 'author',
    title: [
      'Author: say it, check it, follow the status',
      'Автор: сказал голосом, проверил, следит за статусом',
      'Автор: дауыспен айтты, тексерді, мәртебесін бақылайды',
    ],
  },
  { id: 'registry', title: ['Registry and log', 'Реестр и журнал', 'Тізілім және журнал'] },
  {
    id: 'office',
    title: [
      'Curator and protocol office (desktop)',
      'Куратор и аппарат (компьютер)',
      'Куратор және аппарат (компьютер)',
    ],
  },
];

const R = {
  exec: ['Top executive', 'Первый руководитель', 'Бірінші басшы'],
  execCur: ['Executive, curator', 'Руководитель, куратор', 'Басшы, куратор'],
  author: ['Author', 'Автор', 'Автор'],
  audit: ['Executive, auditor', 'Руководитель, аудитор', 'Басшы, аудитор'],
  curator: ['Curator', 'Куратор', 'Куратор'],
  chief: ['Chief of staff', 'Руководитель аппарата', 'Аппарат басшысы'],
};

export const screens = [
  {
    n: 1,
    file: 'Main',
    slug: 'today',
    group: 'exec',
    kind: 'phone',
    role: R.exec,
    title: ['Today', 'Сегодня', 'Бүгін'],
    notes: [
      [
        'Three questions in order: what needs my decision, where the money is, what is stuck.',
        'Три вопроса по порядку: что ждёт моего решения, где деньги, что застряло.',
        'Үш сұрақ ретімен: менің шешімімді не күтіп тұр, ақша қайда, не тұрып қалды.',
      ],
      [
        'Expected money is hatched, confirmed money is solid. They are never added together.',
        'Ожидаемые деньги заштрихованы, подтверждённые закрашены. Они никогда не складываются.',
        'Күтілетін ақша штрихталған, расталған ақша тұтас боялған. Олар ешқашан қосылмайды.',
      ],
    ],
    tryIt: ['Open the first card.', 'Откройте первую карточку.', 'Бірінші карточканы ашыңыз.'],
  },
  {
    n: 2,
    file: 'Topic',
    slug: 'topic',
    group: 'exec',
    kind: 'phone',
    role: R.execCur,
    title: ['Topic card', 'Карточка темы', 'Тақырып карточкасы'],
    notes: [
      [
        'Flags sit above the score: risks first, the number second.',
        'Флаги стоят выше балла: сначала риски, потом цифра.',
        'Жалаушалар балдан жоғары тұр: алдымен тәуекелдер, содан кейін сан.',
      ],
      [
        'Tema-meter is advice: three runs, confidence, reasons with quotes, all seven criteria.',
        'Тема-метр — это совет: три прогона, уверенность, причины с цитатами, все семь критериев.',
        'Тема-метр — кеңес: үш есептеу, сенімділік, дәйексөзі бар себептер, барлық жеті критерий.',
      ],
    ],
    tryIt: [
      'Look through all 7 criteria, then press Reject.',
      'Посмотрите все 7 критериев, затем нажмите «Отклонить».',
      'Барлық 7 критерийді қарап шығыңыз, содан кейін «Қабылдамау» түймесін басыңыз.',
    ],
  },
  {
    n: 3,
    file: 'Decide',
    slug: 'decide',
    group: 'exec',
    kind: 'phone',
    role: R.execCur,
    title: ['Decision', 'Решение', 'Шешім'],
    notes: [
      [
        'A rejection cannot be sent without a dictionary reason, a comment and a no-conflict declaration.',
        'Отказ не отправить без причины из справочника, комментария и отметки об отсутствии конфликта интересов.',
        'Анықтамалықтан себеп, түсініктеме және мүдделер қақтығысы жоқ деген белгі болмайынша бас тарту жіберілмейді.',
      ],
      [
        'The preview shows exactly what the author will see.',
        'Предпросмотр показывает ровно то, что увидит автор.',
        'Алдын ала қарау автор көретін мәтінді дәл көрсетеді.',
      ],
    ],
    tryIt: [
      'Pick a reason, write a comment, tick the box and send.',
      'Выберите причину, напишите комментарий, поставьте отметку и отправьте.',
      'Себепті таңдаңыз, түсініктеме жазыңыз, белгі қойыңыз және жіберіңіз.',
    ],
  },
  {
    n: 4,
    file: 'Pipeline',
    slug: 'pipeline',
    group: 'exec',
    kind: 'phone',
    role: R.exec,
    title: ['Pipeline and money', 'Воронка и деньги', 'Воронка және ақша'],
    notes: [
      [
        'The funnel shows conversion and median days at every stage.',
        'Воронка показывает конверсию и медиану дней на каждом этапе.',
        'Воронка әр кезеңдегі конверсияны және күндер медианасын көрсетеді.',
      ],
      [
        'The time-saved tile is labelled as a model, not a measurement.',
        'Плитка про сэкономленное время подписана как модель, а не измерение.',
        'Үнемделген уақыт туралы тақта өлшем емес, модель деп белгіленген.',
      ],
    ],
    tryIt: [
      'Compare expected and confirmed money by company.',
      'Сравните ожидаемые и подтверждённые деньги по компаниям.',
      'Компаниялар бойынша күтілетін және расталған ақшаны салыстырыңыз.',
    ],
  },
  {
    n: 5,
    file: 'AuthorStart',
    slug: 'start',
    group: 'author',
    kind: 'phone',
    role: R.author,
    title: ['Sign-in by code', 'Вход автора по коду', 'Автордың кодпен кіруі'],
    notes: [
      [
        'A single-use access code instead of a login and a password.',
        'Одноразовый код доступа вместо логина и пароля.',
        'Логин мен құпиясөздің орнына бір реттік кіру коды.',
      ],
      [
        'A plain notice about AI and the right to be reviewed without it.',
        'Простое уведомление об ИИ и право на рассмотрение без него.',
        'ЖИ туралы қарапайым ескерту және онсыз қарауды сұрау құқығы.',
      ],
    ],
    tryIt: [
      'Tick the consent box, then press Continue.',
      'Поставьте согласие и нажмите «Продолжить».',
      'Келісім белгісін қойып, «Жалғастыру» түймесін басыңыз.',
    ],
  },
  {
    n: 6,
    file: 'AuthorSubmit',
    slug: 'submit',
    group: 'author',
    kind: 'phone',
    role: R.author,
    title: ['Voice and files', 'Голос и файлы', 'Дауыс және файлдар'],
    notes: [
      [
        'One big record button and a hint with four things to say.',
        'Одна большая кнопка записи и подсказка: четыре вещи, которые нужно сказать.',
        'Бір үлкен жазу түймесі және айту керек төрт нәрсе туралы кеңес.',
      ],
      [
        'The author sets the confidentiality level.',
        'Уровень конфиденциальности выбирает сам автор.',
        'Құпиялылық деңгейін автордың өзі таңдайды.',
      ],
    ],
    tryIt: [
      'Press the record button and add a file.',
      'Нажмите кнопку записи и добавьте файл.',
      'Жазу түймесін басып, файл қосыңыз.',
    ],
  },
  {
    n: 7,
    file: 'AuthorCheck',
    slug: 'check',
    group: 'author',
    kind: 'phone',
    role: R.author,
    title: ['Here is how we understood you', 'Вот как мы вас поняли', 'Сізді осылай түсіндік'],
    notes: [
      [
        'Every field shows where it came from: voice or file.',
        'У каждого поля указан источник: голос или файл.',
        'Әр өрістің дереккөзі көрсетілген: дауыс немесе файл.',
      ],
      [
        'An uncertain number is asked back. Nothing is sent before the author confirms.',
        'Неуверенно расслышанное число переспрашивается. Ничего не уходит без подтверждения автора.',
        'Анық естілмеген сан қайта сұралады. Автор растамайынша ештеңе жіберілмейді.',
      ],
    ],
    tryIt: ['Confirm the number and submit.', 'Подтвердите число и отправьте.', 'Санды растап, жіберіңіз.'],
  },
  {
    n: 8,
    file: 'AuthorStatus',
    slug: 'status',
    group: 'author',
    kind: 'phone',
    role: R.author,
    title: ['Topic status', 'Статус темы', 'Тақырып мәртебесі'],
    notes: [
      [
        'The author sees the stage, who holds the topic and the deadline.',
        'Автор видит этап, у кого тема и срок.',
        'Автор кезеңді, тақырып кімде екенін және мерзімін көреді.',
      ],
      [
        'A rejection always comes with a reason, a comment and who decided.',
        'Отказ всегда приходит с причиной, комментарием и тем, кто принял решение.',
        'Бас тарту әрқашан себебімен, түсініктемесімен және шешім қабылдаған адаммен бірге көрсетіледі.',
      ],
    ],
    tryIt: ['Add the missing file.', 'Добавьте недостающий файл.', 'Жетіспейтін файлды қосыңыз.'],
  },
  {
    n: 9,
    file: 'Bot',
    slug: 'bot',
    group: 'author',
    kind: 'phone',
    role: R.author,
    title: ['Messenger bot (stage 2)', 'Бот в мессенджере (этап 2)', 'Мессенджердегі бот (2-кезең)'],
    notes: [
      [
        'A closed workflow: code, consent, voice, file, confirmation, status.',
        'Закрытый сценарий: код, согласие, голос, файл, подтверждение, статус.',
        'Жабық сценарий: код, келісім, дауыс, файл, растау, мәртебе.',
      ],
      [
        'The bot does not answer general questions. It is not a chat assistant.',
        'На посторонние вопросы бот не отвечает. Это не чат-помощник.',
        'Бот бөгде сұрақтарға жауап бермейді. Бұл чат-көмекші емес.',
      ],
    ],
    tryIt: [
      'Read the dialogue from top to bottom.',
      'Прочитайте диалог сверху вниз.',
      'Диалогты жоғарыдан төмен қарай оқыңыз.',
    ],
  },
  {
    n: 10,
    file: 'Topics',
    slug: 'topics',
    group: 'registry',
    kind: 'phone',
    role: R.execCur,
    title: ['All topics', 'Все темы (реестр)', 'Барлық тақырыптар (тізілім)'],
    notes: [
      [
        'One registry with search by title or number.',
        'Один реестр с поиском по названию или номеру.',
        'Атауы немесе нөмірі бойынша іздеуі бар бір тізілім.',
      ],
      [
        'Filters: mine, stuck, closed.',
        'Фильтры: мои, застрявшие, закрытые.',
        'Сүзгілер: менікі, тұрып қалған, жабылған.',
      ],
    ],
    tryIt: ['Type 142 in the search box.', 'Наберите 142 в поиске.', 'Іздеу жолына 142 деп теріңіз.'],
  },
  {
    n: 11,
    file: 'Log',
    slug: 'log',
    group: 'registry',
    kind: 'phone',
    role: R.audit,
    title: ['Log and chain check', 'Журнал и проверка цепочки', 'Журнал және тізбекті тексеру'],
    notes: [
      [
        'Every decision, view and change is recorded, with the previous value.',
        'Каждое решение, просмотр и изменение записаны, с прежним значением.',
        'Әр шешім, қарау және өзгеріс бұрынғы мәнімен бірге жазылған.',
      ],
      [
        'Honest wording: any tampering becomes visible. We do not claim the log cannot be changed.',
        'Честная формулировка: любая подмена становится видна. Мы не обещаем, что журнал невозможно изменить.',
        'Адал тұжырым: кез келген бұрмалау көрініп қалады. Журналды өзгерту мүмкін емес деп уәде бермейміз.',
      ],
    ],
    tryIt: [
      'Press “Check the chain now”.',
      'Нажмите «Проверить цепочку сейчас».',
      '«Тізбекті қазір тексеру» түймесін басыңыз.',
    ],
  },
  {
    n: 12,
    file: 'Curator',
    slug: 'curator',
    group: 'office',
    kind: 'desk',
    role: R.curator,
    title: ['Curator workspace', 'Рабочее место куратора', 'Куратордың жұмыс орны'],
    notes: [
      [
        'The queue is sorted by deadline, never by score.',
        'Очередь отсортирована по сроку, а не по баллу.',
        'Кезек балл бойынша емес, мерзім бойынша сұрыпталған.',
      ],
      [
        'Four actions: take, return for rework, reject, escalate.',
        'Четыре действия: взять, вернуть на доработку, отклонить, эскалировать.',
        'Төрт әрекет: қабылдап алу, пысықтауға қайтару, қабылдамау, эскалациялау.',
      ],
    ],
    tryIt: [
      'Open another row of the table.',
      'Откройте другую строку таблицы.',
      'Кестенің басқа жолын ашыңыз.',
    ],
  },
  {
    n: 13,
    file: 'Office',
    slug: 'office',
    group: 'office',
    kind: 'desk',
    role: R.chief,
    title: [
      'Protocol office: routes, codes, rules',
      'Аппарат: маршруты, коды, правила',
      'Аппарат: бағыттар, кодтар, ережелер',
    ],
    notes: [
      [
        'AI suggests a route and shows the rule. A person confirms.',
        'ИИ предлагает маршрут и показывает правило. Подтверждает человек.',
        'ЖИ бағытты ұсынады және ережені көрсетеді. Адам растайды.',
      ],
      [
        'Deadlines, bands and the two-key threshold are a versioned draft awaiting approval.',
        'Сроки, зоны и порог двух подписей — версионируемый черновик, ждёт утверждения.',
        'Мерзімдер, аймақтар және екі қол қою шегі — нұсқаланатын жоба, бекітуді күтіп тұр.',
      ],
    ],
    tryIt: [
      'Confirm a route, then issue an access code.',
      'Подтвердите маршрут, затем выдайте код доступа.',
      'Бағытты растаңыз, содан кейін кіру кодын беріңіз.',
    ],
  },
];

// Shell strings.
export const ui = {
  all: ['All screens', 'Все экраны', 'Барлық экрандар'],
  demo: ['Prototype · fictional data', 'Прототип · данные вымышленные', 'Прототип · деректер ойдан алынған'],
  notice: ['What to notice', 'На что смотреть', 'Неге назар аудару керек'],
  tryIt: ['Try it', 'Попробуйте', 'Қолданып көріңіз'],
  prev: ['Back', 'Назад', 'Артқа'],
  next: ['Next', 'Дальше', 'Келесі'],
  scroll: ['Scroll inside the phone', 'Листайте внутри телефона', 'Телефон ішінде айналдырыңыз'],
  screen: ['Screen', 'Экран', 'Экран'],
  of: ['of', 'из', '/'],
  // Landing page.
  heroKicker: ['Clickable prototype', 'Кликабельный прототип', 'Басуға болатын прототип'],
  heroH1: [
    'One door for every business proposal',
    'Одна дверь для всех тем холдинга',
    'Холдингтің барлық тақырыптарына бір есік',
  ],
  heroSub: [
    'Say it by voice, get a clear card, an AI advice score, a route, a deadline and a record in the log. AI advises, a person decides.',
    'Сказал голосом — получил понятную карточку, совет ИИ с баллом, маршрут, срок и запись в журнале. ИИ советует, решает человек.',
    'Дауыспен айттыңыз — түсінікті карточка, ЖИ кеңесі мен балы, бағыт, мерзім және журналдағы жазба дайын. ЖИ кеңес береді, шешімді адам қабылдайды.',
  ],
  pathExec: ['Executive path', 'Путь руководителя', 'Басшының жолы'],
  pathExecSub: ['Today → card → decision', 'Сегодня → карточка → решение', 'Бүгін → карточка → шешім'],
  pathAuthor: ['Author path', 'Путь автора', 'Автордың жолы'],
  pathAuthorSub: [
    'Code → voice → check → status',
    'Код → голос → проверка → статус',
    'Код → дауыс → тексеру → мәртебе',
  ],
  fact1: ['13 screens', '13 экранов', '13 экран'],
  fact2: ['3 languages', '3 языка', '3 тіл'],
  fact3: ['fictional data', 'данные вымышленные', 'деректер ойдан алынған'],
  kkDraft: ['', '', 'Қазақша мәтін — жоба нұсқасы, тіл маманы тексеруі керек.'],
  foot: [
    'This is an interface prototype, not the working system: nothing is saved or sent. All people, companies and amounts are fictional.',
    'Это прототип интерфейса, а не работающая система: ничего не сохраняется и никуда не отправляется. Все люди, компании и суммы вымышлены.',
    'Бұл жұмыс істеп тұрған жүйе емес, интерфейс прототипі: ештеңе сақталмайды және ешқайда жіберілмейді. Барлық адамдар, компаниялар мен сомалар ойдан алынған.',
  ],
  phone: ['phone', 'телефон', 'телефон'],
  desk: ['desktop', 'компьютер', 'компьютер'],
  // Co-brand strings. build.mjs ships keys starting with "brand" only with a brand pack (README.md).
  // "Powered by" is part of the approved co-brand lockup and stays in English in every locale.
  brandPoweredBy: ['Powered by', 'Powered by', 'Powered by'],
  brandGroup: ['Brand', 'Бренд', 'Бренд'],
  brandCard: ['Brand and design system', 'Бренд и дизайн-система', 'Бренд және дизайн жүйесі'],
  brandCardSub: [
    'Co-brand lockups, palette, type, components, the curator queue and the topic card.',
    'Совместные логотипы, палитра, шрифты, компоненты, очередь куратора и карточка темы.',
    'Бірлескен логотиптер, палитра, қаріптер, компоненттер, куратор кезегі және тақырып карточкасы.',
  ],
  brandKind: ['page', 'страница', 'бет'],
};
