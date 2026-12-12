// Interface strings that the page needs beyond content.mjs: controls, labels and short notes. No
// facts live here except `what`, which carries its own sources like everything in content.mjs.
// Every text is [English, Russian, Kazakh]; English is the source, Kazakh is a machine draft.
// Keys starting with "brand" ship only with a co-brand pack (see build.mjs and README.md).

export const what = {
  text: [
    'TEMA is the single door through which every business proposal enters the holding: the author speaks or attaches files, the system builds a card, AI gives advice with its reasons, people decide, and every action goes into a log that nobody can change unnoticed.',
    'TEMA — единая «дверь» для всех тем холдинга: автор говорит или прикладывает файлы, система собирает карточку, ИИ даёт совет с объяснением, решают люди, а каждое действие пишется в журнал, который нельзя незаметно изменить.',
    'TEMA — холдингтің барлық тақырыбына арналған бірыңғай «есік»: автор айтады немесе файл тіркейді, жүйе карточка құрастырады, ЖИ түсіндірмесімен кеңес береді, адамдар шешеді, ал әр әрекет білдірмей өзгертуге болмайтын журналға жазылады.',
  ],
  src: [
    ['product', '§1 One-paragraph definition'],
    ['obzor', 'Что такое TEMA'],
    ['claude', 'Product invariants'],
  ],
};

export const strings = {
  whatTitle: ['What TEMA is', 'Что такое TEMA', 'TEMA деген не'],
  kzPlatform: ['Kazakhstan', 'Казахстан', 'Қазақстан'],
  fictional: [
    'All people, companies and amounts in examples are fictional.',
    'Все люди, компании и суммы в примерах вымышлены.',
    'Мысалдардағы барлық адамдар, компаниялар мен сомалар ойдан алынған.',
  ],
  builtOn: ['Page built', 'Страница собрана', 'Бет жиналды'],
  showOnModel: ['Show on the model', 'Показать на модели', 'Модельде көрсету'],
  view: ['View', 'Вид', 'Көрініс'],
  layers: ['Layers', 'Слои', 'Қабаттар'],
  exitJourney: ['Close the journey', 'Закрыть показ пути', 'Жолды көрсетуді жабу'],
  connections: ['Connections', 'Связи', 'Байланыстар'],
  outgoing: ['to', 'к', 'қайда'],
  incoming: ['from', 'от', 'қайдан'],
  noStage: ['No stage set yet', 'Этап ещё не назначен', 'Кезең әлі белгіленбеген'],
  allowYes: ['Allowed', 'Можно', 'Болады'],
  allowConditional: ['Only with approval', 'Только с одобрения', 'Тек мақұлдаумен'],
  flowsTitle: ['The same rules as flows', 'Те же правила как потоки', 'Сол ережелер ағын ретінде'],
  weight: ['weight', 'вес', 'салмақ'],
  byRules: ['by rules, not AI', 'по правилам, не ИИ', 'ережемен, ЖИ емес'],
  criteriaTitle: [
    'Criteria and draft weights',
    'Критерии и черновые веса',
    'Критерийлер және жоба салмақтар',
  ],
  levelsTitle: ['Levels', 'Уровни', 'Деңгейлер'],
  runsWord: [
    'runs per criterion, median taken',
    'прогона на критерий, берётся медиана',
    'есептеу әр критерийге, медиана алынады',
  ],
  bandsTitle: ['Bands on the total', 'Категории по итогу', 'Қорытынды бойынша санаттар'],
  whoTitle: ['Who computes what', 'Кто что считает', 'Кім нені есептейді'],
  hoursTitle: ['Hours saved per month', 'Сэкономлено часов в месяц', 'Айына үнемделген сағат'],
  findingsLegend: ['Review findings', 'Находки проверки', 'Тексеру нәтижелері'],
  minutesAxis: ['minutes per topic', 'минут на тему', 'тақырыпқа минут'],
  werAxis: ['word error rate, %', 'доля ошибочных слов, %', 'қате сөздер үлесі, %'],
  textVersion: ['Text version of the model', 'Текстовая версия модели', 'Модельдің мәтіндік нұсқасы'],
  textVersionSub: [
    'The same blocks as in the 3D model, layer by layer, with their sources.',
    'Те же блоки, что и в 3D-модели, по слоям и с источниками.',
    '3D модельдегі блоктар, қабат бойынша, дереккөздерімен.',
  ],
  scrollCue: ['Scroll for the one-pager', 'Ниже — всё на одной странице', 'Төменде — бәрі бір бетте'],
  nodeHint: ['Tap any block', 'Нажмите на любой блок', 'Кез келген блокты басыңыз'],
  tableCaption: ['Values of the chart', 'Значения графика', 'График мәндері'],
  stepOfTotal: ['Step', 'Шаг', 'Қадам'],
  statusWord: ['Status', 'Статус', 'Мәртебе'],
  zoneWord: ['Runs', 'Где', 'Қайда'],
  roleWord: ['Role', 'Роль', 'Рөлі'],
  model3d: ['3D model', '3D-модель', '3D модель'],
  researchWord: ['Research', 'Исследование', 'Зерттеу'],
  perTopic: ['saved per topic', 'экономия на тему', 'бір тақырыпқа үнемдеу'],
  // The approved co-brand lockup keeps "Powered by" in English in every locale (design/prototype/site.mjs).
  brandPoweredBy: ['Powered by', 'Powered by', 'Powered by'],
};
