import type { LegalPart } from './legal-text'

/**
 * Podmínky užívání platformy Lonvita — the full text, word for word as approved (the source is the
 * lawyers' "Lonvita - Podmínky užívání.docx"). Don't reword it here: a change of the text is a new
 * version (TERMS_VERSION in lib/legal), announced to the users 30 days ahead (čl. 12 odst. 2).
 *
 * Articles are numbered 1–22 across the parts and clauses by their order ("12.2"), so the text's own
 * references ("podle čl. 8") hold as long as nothing is inserted in the middle.
 */

export const TERMS_PARTS: LegalPart[] = [
  {
    letter: 'A',
    title: 'SPOLEČNÁ ČÁST',
    articles: [
      {
        number: 1,
        title: 'OBECNÁ USTANOVENÍ A POUČENÍ',
        clauses: [
          {
            lead: 'Úvodní ustanovení.',
            text: 'Tyto Podmínky upravují vzájemná práva a povinnosti Lonvity a vás při poskytování a využívání Služeb, a to bez ohledu na to, zda Platformu využíváte jako Uživatel Lonvity, Pořadatel, Obec nebo Zástupce obce.',
          },
          {
            lead: 'Členění Podmínek.',
            text: 'Tyto Podmínky tvoří jediný dokument, který je rozdělen na následující části:',
            items: [
              'Společná část – obsahuje obecná ustanovení vztahující se na všechny osoby využívající Platformu.',
              'Podmínky pro Uživatele Lonvity – obsahuje zvláštní ustanovení týkající se účasti na Akcích, dobrovolnické činnosti a dalšího zapojení do komunitního života prostřednictvím Platformy.',
              'Podmínky pro Pořadatele a Obce – obsahuje zvláštní ustanovení týkající se organizace Akcí, správy dobrovolnických aktivit, komunikace s Uživateli Lonvity a využívání dalších nástrojů určených Pořadatelům a Obcím.',
            ],
            after: 'Nedílnou součástí těchto Podmínek je Příloha č. 1 – Formulář pro odstoupení od Smlouvy.',
          },
          {
            lead: 'Vztah jednotlivých částí Podmínek.',
            text: 'Není-li stanoveno jinak, použijí se vždy ustanovení Společné části. V případě rozporu mezi Společnou částí a zvláštními částmi Podmínek mají přednost ustanovení příslušné zvláštní části. Pokud Platformu využíváte ve více rolích, vztahují se na vás ustanovení všech odpovídajících částí Podmínek.',
          },
          {
            lead: 'Individuální smluvní ujednání.',
            text: 'Pokud jste s Lonvitou uzavřeli individuální smlouvu o poskytování Služeb, použijí se tyto Podmínky v rozsahu stanoveném touto smlouvou. V případě rozporu mají individuálně sjednaná ustanovení přednost před těmito Podmínkami. Individuální smlouvou nejsou dotčeny samostatné smluvní vztahy mezi Lonvitou a ostatními osobami využívajícími Platformu.',
          },
          {
            lead: 'Ochrana osobních údajů.',
            text: 'Informace o zpracování osobních údajů Lonvitou z pozice správce osobních údajů jsou uvedeny v Zásadách ochrany osobních údajů. Pokud Lonvita při poskytování Služeb zpracovává osobní údaje pro Obec nebo Pořadatele jako zpracovatel osobních údajů, řídí se takové zpracování Zpracovatelskými podmínkami, které tvoří součást příslušné Smlouvy. V otázkách zpracování osobních údajů jménem správce mají Zpracovatelské podmínky přednost před ostatními smluvními ujednáními.',
          },
        ],
      },
      {
        number: 2,
        title: 'DEFINICE',
        clauses: [
          {
            lead: '„Akce“',
            text: 'je kulturní, sportovní, vzdělávací, společenská, dobrovolnická nebo jiná aktivita zveřejněná prostřednictvím Platformy.',
          },
          {
            lead: '„Data Act“',
            text: 'je nařízení Evropského parlamentu a Rady (EU) 2023/2854 o harmonizovaných pravidlech pro spravedlivý přístup k datům a jejich využívání (nařízení o datech).',
          },
          {
            lead: '„Dobrovolník“',
            text: 'je Uživatel Lonvity, který se prostřednictvím Platformy zapojil do skupiny dobrovolníků některé z Obcí.',
          },
          {
            lead: '„DSA“',
            text: 'je nařízení Evropského parlamentu a Rady (EU) 2022/2065 o jednotném trhu digitálních služeb (nařízení o digitálních službách).',
          },
          {
            lead: '„GDPR“',
            text: 'je nařízení Evropského parlamentu a Rady (EU) 2016/679 o ochraně fyzických osob v souvislosti se zpracováním osobních údajů a o volném pohybu těchto údajů (obecné nařízení o ochraně osobních údajů).',
          },
          {
            lead: '„Lonvita“ nebo také „my“',
            text: 'je společnost Lonvita platform s.r.o., IČO: 29995001, se sídlem Makovského 1558/11, Žďár nad Sázavou 7, 591 01 Žďár nad Sázavou, zapsaná v obchodním rejstříku vedeném u Krajského soudu v Brně pod sp. zn. C 153790, kontaktní e-mail: info@lonvita.cz.',
          },
          {
            lead: '„Obec“',
            text: 'je obec, město, svazek obcí, mikroregion, místní akční skupina nebo jiný obdobný subjekt, kterému Lonvita na základě individuální smlouvy nebo v jejím rámci umožňuje využívat Služby určené těmto subjektům.',
          },
          {
            lead: '„Obsah“',
            text: 'jsou veškeré texty, fotografie, videozáznamy, grafické prvky, loga, popisy Akcí, hodnocení, komentáře a další materiály, které na Platformu vložíte nebo jejím prostřednictvím zveřejníte.',
          },
          {
            lead: '„P2B“',
            text: 'je nařízení Evropského parlamentu a Rady (EU) 2019/1150 o podpoře spravedlnosti a transparentnosti pro podnikatelské uživatele online zprostředkovatelských služeb.',
          },
          {
            lead: '„Platforma“',
            text: 'jsou webové stránky Lonvity dostupné na adrese www.lonvita.cz, webová aplikace Lonvita a další související aplikace, softwarové produkty a služby, které Lonvita zpřístupňuje nebo může v budoucnu zpřístupnit.',
          },
          {
            lead: '„Podmínky“',
            text: 'jsou tyto podmínky užívání platformy Lonvita.',
          },
          {
            lead: '„Pořadatel“',
            text: 'je fyzická nebo právnická osoba, která prostřednictvím Platformy organizuje Akce nebo jiné aktivity. Ustanovení týkající se Pořadatele se vztahují také na osoby, které Platformu využívají jeho jménem, v rozsahu odpovídajícím jejich činnosti. Pořadatelem může být také Obec.',
          },
          {
            lead: '„Služby“',
            text: 'jsou online softwarové služby a související nástroje poskytované Lonvitou, zejména nástroje pro vyhledávání a organizaci Akcí, přihlašování na Akce, koordinaci dobrovolnické činnosti, komunikaci, správu komunitního života a další funkce Platformy.',
          },
          {
            lead: '„Smlouva“',
            text: 'je smlouva o poskytování Služeb uzavřená mezi Lonvitou a vámi, jejíž součástí jsou tyto Podmínky. Smlouva může být uzavřena prostřednictvím Platformy nebo individuálně mimo Platformu.',
          },
          {
            lead: '„Uživatel Lonvity“',
            text: 'je fyzická osoba, která využívá Platformu, a to s registrací nebo bez registrace, zejména za účelem vyhledávání Akcí, účasti na Akcích, zapojení do dobrovolnických aktivit nebo jiného zapojení do komunitního života.',
          },
          {
            lead: '„Uživatelský účet“',
            text: 'je účet vytvořený na Platformě, prostřednictvím kterého můžete využívat Služby, spravovat své údaje a využívat jednotlivé funkce Platformy v rozsahu svých oprávnění.',
          },
          {
            lead: '„Zásady ochrany osobních údajů“',
            text: 'jsou informace o zpracování osobních údajů Lonvitou z pozice správce osobních údajů dostupné na Platformě.',
          },
          {
            lead: '„Zástupce obce“',
            text: 'je fyzická osoba, která je Obcí pověřena k využívání Platformy jejím jménem, zejména ke správě jejího prostoru na Platformě, správě uživatelských oprávnění nebo komunikaci s Uživateli Lonvity.',
          },
          {
            lead: '„Zpracovatelské podmínky“',
            text: 'jsou samostatný dokument upravující práva a povinnosti Lonvity a příslušného správce osobních údajů při zpracování osobních údajů podle čl. 28 GDPR.',
          },
        ],
      },
      {
        number: 3,
        title: 'POVAHA SLUŽEB',
        clauses: [
          {
            lead: 'Účel Platformy.',
            text: 'Platforma slouží k podpoře komunitního života a propojení obyvatel, místních spolků, Pořadatelů a Obcí. Umožňuje zejména vyhledávat a zveřejňovat Akce, přihlašovat se na ně, koordinovat dobrovolnickou činnost, komunikovat a využívat související organizační nástroje.',
          },
          {
            lead: 'Postavení Lonvity.',
            text: 'Lonvita je poskytovatelem softwarového řešení. Lonvita sama Akce neorganizuje, nezajišťuje jejich konání ani průběh, neposkytuje služby nabízené Pořadateli a nevystupuje jako jejich zástupce. Využití Platformy k organizaci Akce nemění postavení ani odpovědnost příslušného Pořadatele.',
          },
          {
            lead: 'Vztahy mezi uživateli Platformy.',
            text: 'Právní vztahy související s organizací Akcí, účastí na nich, výkonem dobrovolnické činnosti nebo jinými aktivitami zajišťovanými prostřednictvím Platformy vznikají přímo mezi osobami, kterých se příslušná aktivita týká. Lonvita není stranou těchto právních vztahů a neodpovídá za plnění povinností vyplývajících z těchto vztahů. Tím není dotčena odpovědnost Lonvity za poskytování vlastních Služeb a plnění jejích zákonných povinností.',
          },
          {
            lead: 'Rozsah Služeb.',
            text: 'Rozsah dostupných Služeb se může lišit v závislosti na vaší uživatelské roli, rozsahu vašich oprávnění, zapojení příslušné Obce a sjednaném rozsahu Služeb. Některé funkce Platformy mohou být dostupné pouze registrovaným osobám nebo osobám s příslušným oprávněním.',
          },
          {
            lead: 'Bezplatné a placené Služby.',
            text: 'Služby určené Uživatelům Lonvity a samostatným Pořadatelům jsou poskytovány bezplatně. Cena a rozsah Služeb poskytovaných Obcím jsou sjednány v individuálních smlouvách. Případná cena za účast na Akci je stanovena příslušným Pořadatelem a není cenou za Služby poskytované Lonvitou.',
          },
          {
            lead: 'Rozvoj Platformy.',
            text: 'Lonvita Platformu průběžně vyvíjí a může zpřístupňovat nové funkce, produkty a doplňkové Služby, a to i za úplatu. Využívání těchto Služeb může být podmíněno přijetím zvláštních podmínek nebo uzavřením samostatné dohody.',
          },
        ],
      },
      {
        number: 4,
        title: 'UZAVŘENÍ SMLOUVY A UŽIVATELSKÝ ÚČET',
        clauses: [
          {
            lead: 'Uzavření Smlouvy.',
            text: 'Smlouva s Uživatelem Lonvity je uzavřena dokončením registrace na Platformě a přijetím těchto Podmínek. Smlouva s Pořadatelem je uzavřena přijetím těchto Podmínek Pořadatelem nebo jeho oprávněným zástupcem v rámci získání příslušného uživatelského oprávnění. Smlouva s Obcí je uzavírána individuálně mimo Platformu. Podmínky jsou dostupné na Platformě ve formě umožňující jejich uložení a vytištění. Uzavření Smlouvy prostřednictvím Platformy vám potvrdíme e-mailem společně se zněním přijatých Podmínek.',
          },
          {
            lead: 'Věkové omezení.',
            text: 'Uživatelský účet si může založit fyzická osoba, která dosáhla věku 15 let. Osoby mladší 18 let mohou Služby využívat pouze v rozsahu odpovídajícím jejich svéprávnosti. Jako Pořadatel nebo Zástupce obce může na Platformě jednat pouze osoba, která dosáhla věku 18 let.',
          },
          {
            lead: 'Registrace.',
            text: 'Uživatelský účet si můžete vytvořit prostřednictvím registračního formuláře nebo s využitím podporované služby třetí strany. Na vaši žádost vám Lonvita může poskytnout součinnost při vytvoření Uživatelského účtu.',
          },
          {
            lead: 'Jednání jménem jiné osoby.',
            text: 'Pokud uzavíráte Smlouvu nebo využíváte Platformu jménem jiné osoby, prohlašujete, že jste k takovému jednání oprávněni. O zániku nebo změně tohoto oprávnění jste povinni Lonvitu bez zbytečného odkladu informovat.',
          },
          {
            lead: 'Uživatelský účet.',
            text: 'Každá fyzická osoba může mít pouze jeden Uživatelský účet, jehož prostřednictvím může využívat Platformu ve více uživatelských rolích. Uživatelský účet je nepřenosný a nesmíte umožnit jeho používání jiné osobě.',
          },
          {
            lead: 'Správnost údajů.',
            text: 'Při registraci i následném využívání Platformy jste povinni uvádět pravdivé, úplné a aktuální údaje a v případě jejich změny je bez zbytečného odkladu aktualizovat.',
          },
          {
            lead: 'Zabezpečení Uživatelského účtu.',
            text: 'Jste povinni chránit své přihlašovací údaje před zneužitím a přijmout přiměřená opatření k zabezpečení svého Uživatelského účtu. Pokud zjistíte nebo máte důvodné podezření, že došlo k jeho neoprávněnému použití, jste povinni nás o tom bez zbytečného odkladu informovat.',
          },
        ],
      },
      {
        number: 5,
        title: 'PRÁVA A POVINNOSTI UŽIVATELŮ',
        clauses: [
          {
            lead: 'Užívání Platformy.',
            text: 'Platformu jste oprávněni využívat pouze v souladu s jejím určením, těmito Podmínkami, rozsahem vašich oprávnění a právními předpisy. Při využívání Platformy jste povinni respektovat práva a oprávněné zájmy ostatních osob.',
          },
          {
            lead: 'Zakázané jednání.',
            text: 'Při využívání Platformy je zejména zakázáno:',
            items: [
              'narušovat nebo ohrožovat její bezpečnost, dostupnost či řádné fungování;',
              'obcházet technická, bezpečnostní nebo přístupová omezení;',
              'neoprávněně získávat, shromažďovat nebo využívat údaje dostupné na Platformě, včetně jejich automatizovaného získávání;',
              'vydávat se za jinou osobu nebo zneužívat oprávnění či Uživatelský účet jiné osoby;',
              'zasílat nevyžádaná sdělení, šířit škodlivý software nebo využívat Platformu k podvodnému či jinému protiprávnímu jednání;',
              'využívat Platformu způsobem, který neoprávněně zasahuje do práv Lonvity nebo třetích osob.',
            ],
          },
          {
            lead: 'Odpovědnost za Obsah.',
            text: 'Odpovídáte za Obsah, který na Platformu vkládáte nebo jejím prostřednictvím zpřístupňujete, zejména za jeho zákonnost a za to, že jste oprávněni jej takovým způsobem využívat. Podrobnější pravidla týkající se Obsahu jsou uvedena v čl. 7 a 8 těchto Podmínek.',
          },
          {
            lead: 'Součinnost.',
            text: 'Jste povinni poskytnout Lonvitě přiměřenou součinnost, pokud je nezbytná pro řádné poskytování Služeb, řešení technických problémů, zabezpečení Platformy nebo předcházení jejímu zneužívání.',
          },
        ],
      },
      {
        number: 6,
        title: 'PRÁVA A POVINNOSTI LONVITY',
        clauses: [
          {
            lead: 'Poskytování Služeb.',
            text: 'Lonvita poskytuje Služby s odbornou péčí a vynakládá přiměřené úsilí k zajištění řádného, bezpečného a nepřetržitého fungování Platformy. Není-li individuálně sjednáno jinak, Lonvita negarantuje nepřetržitou dostupnost Platformy ani konkrétní úroveň její dostupnosti.',
          },
          {
            lead: 'Údržba Platformy.',
            text: 'Lonvita je oprávněna dočasně omezit dostupnost Platformy nebo jejích jednotlivých funkcí zejména za účelem údržby, aktualizací, odstraňování technických problémů nebo zajištění bezpečnosti.',
          },
          {
            lead: 'Technické požadavky.',
            text: 'K využívání Služeb je nezbytné připojení k internetu a kompatibilní zařízení s odpovídajícím softwarovým vybavením, zejména podporovaným webovým prohlížečem. Zajištění těchto prostředků je na vaší straně.',
          },
          {
            lead: 'Vývoj a aktualizace Platformy.',
            text: 'Lonvita je oprávněna Platformu průběžně aktualizovat, upravovat a rozšiřovat, zejména z důvodu technologického vývoje, zajištění bezpečnosti, zlepšování Služeb nebo změn právních předpisů. Při těchto změnách Lonvita respektuje sjednaný rozsah Služeb a vaše práva vyplývající z právních předpisů.',
          },
          {
            lead: 'Služby třetích stran.',
            text: 'Lonvita může při poskytování Služeb využívat služby třetích stran, zejména hostingové, komunikační, mapové a další technologické služby. Využitím těchto služeb není dotčena odpovědnost Lonvity za plnění jejích vlastních povinností.',
          },
          {
            lead: 'Technická podpora.',
            text: 'V případě dotazů nebo technických problémů souvisejících s využíváním Platformy se na nás můžete obrátit prostřednictvím e-mailu info@lonvita.cz. Požadavky týkající se samotných Akcí, jejich organizace nebo účasti na nich směřujte na příslušného Pořadatele.',
          },
        ],
      },
      {
        number: 7,
        title: 'DUŠEVNÍ VLASTNICTVÍ A LICENCE',
        clauses: [
          {
            lead: 'Práva k Platformě.',
            text: 'Platforma a její jednotlivé součásti, zejména zdrojový kód, grafické zpracování, databáze a označení Lonvita, jsou chráněny právními předpisy upravujícími práva duševního vlastnictví. Tato práva náleží Lonvitě nebo třetím osobám, od kterých Lonvita získala příslušná oprávnění.',
          },
          {
            lead: 'Licence k Platformě.',
            text: 'Lonvita vám po dobu trvání Smlouvy poskytuje nevýhradní a nepřevoditelné oprávnění využívat Platformu v rozsahu poskytovaných Služeb a v souladu s těmito Podmínkami. Nejste oprávněni toto oprávnění poskytnout třetí osobě ani Platformu kopírovat, upravovat nebo jinak využívat nad rámec Smlouvy, s výjimkou případů dovolených právními předpisy.',
          },
          {
            lead: 'Práva k Obsahu.',
            text: 'Vložením Obsahu na Platformu nedochází k převodu práv k tomuto Obsahu na Lonvitu. Vložením Obsahu poskytujete Lonvitě bezúplatnou a nevýhradní licenci k jeho užití v rozsahu nezbytném pro poskytování Služeb, zejména k jeho ukládání, zobrazování, zpřístupňování a nezbytným technickým úpravám.',
          },
          {
            lead: 'Rozsah licence k Obsahu.',
            text: 'Licence podle předchozího odstavce trvá po dobu, po kterou je Obsah oprávněně uchováván na Platformě, a nezahrnuje oprávnění využívat Obsah pro vlastní marketingové účely Lonvity. Odpovídáte za to, že jste oprávněni Obsah na Platformu vložit a poskytnout Lonvitě příslušnou licenci.',
          },
        ],
      },
      {
        number: 8,
        title: 'UJEDNÁNÍ O NEZÁKONNÉM OBSAHU',
        clauses: [
          {
            lead: 'Pravidla Obsahu.',
            text: 'Na Platformu je zakázáno vkládat nebo jejím prostřednictvím zpřístupňovat Obsah, který:',
            items: [
              'je v rozporu s právními předpisy nebo dobrými mravy;',
              'zasahuje do práv třetích osob, zejména práv duševního vlastnictví, práva na ochranu osobnosti nebo soukromí;',
              'je nenávistný, diskriminační, výhružný, urážlivý, podvodný nebo klamavý;',
              'obsahuje neoprávněně zveřejněné osobní údaje jiných osob;',
              'slouží k šíření nevyžádaných obchodních sdělení, reklamy nesouvisející s účelem Platformy nebo volební kampaně;',
              'jinak porušuje tyto Podmínky.',
            ],
          },
          {
            lead: 'Kontaktní místo.',
            text: 'V souladu s DSA je kontaktním místem Lonvity pro příjemce Služeb, příslušné orgány členských států, Evropskou komisi a Evropský sbor pro digitální služby e-mailová adresa info@lonvita.cz. Komunikace prostřednictvím tohoto kontaktního místa probíhá v českém nebo v anglickém jazyce.',
          },
          {
            lead: 'Oznamování nezákonného Obsahu.',
            text: 'Kterákoliv osoba může Lonvitě elektronicky oznámit výskyt Obsahu, který považuje za nezákonný, prostřednictvím kontaktního místa nebo příslušné funkce Platformy, je-li dostupná. Oznámení by mělo obsahovat:',
            items: [
              'dostatečně odůvodněné vysvětlení, proč je Obsah považován za nezákonný;',
              'přesné elektronické umístění Obsahu, zejména jeho URL adresu, a případně další informace umožňující jeho identifikaci;',
              'jméno a e-mailovou adresu oznamovatele, s výjimkou případů stanovených DSA;',
              'prohlášení oznamovatele, že je v dobré víře přesvědčen o správnosti a úplnosti uvedených informací.',
            ],
          },
          {
            lead: 'Posuzování oznámení.',
            text: 'Lonvita potvrzuje přijetí oznámení a informuje oznamovatele o přijatém rozhodnutí a dostupných možnostech nápravy v souladu s DSA. Oznámení posuzuje včas, pečlivě, objektivně a bez svévole.',
          },
          {
            lead: 'Opatření proti závadnému Obsahu.',
            text: 'Pokud je Obsah nezákonný nebo porušuje tyto Podmínky, může Lonvita zejména omezit jeho viditelnost, znepřístupnit jej nebo odstranit, případně v odůvodněných případech omezit či ukončit poskytování Služeb osobě, která jej zpřístupnila. Při přijímání opatření Lonvita zohledňuje povahu a závažnost porušení, práva dotčených osob a přiměřenost opatření. Opatření mohou být přijata na základě oznámení nebo z vlastního podnětu Lonvity.',
          },
          {
            lead: 'Odůvodnění opatření.',
            text: 'O přijatém opatření, jeho důvodech a dostupných možnostech nápravy Lonvita informuje dotčenou osobu v rozsahu stanoveném DSA. Tím není dotčeno vaše právo využít zákonné prostředky ochrany.',
          },
          {
            lead: 'Kontrola Obsahu.',
            text: 'Lonvita nemá obecnou povinnost kontrolovat veškerý Obsah ukládaný nebo zpřístupňovaný prostřednictvím Platformy ani aktivně vyhledávat skutečnosti nasvědčující protiprávní činnosti. Tím nejsou dotčeny povinnosti Lonvity vyplývající z DSA a dalších právních předpisů.',
          },
          {
            lead: 'Způsob moderování Obsahu.',
            text: 'Lonvita je oprávněna při vyhledávání a posuzování Obsahu a přijímání opatření podle tohoto článku využívat manuální i automatizované postupy, včetně algoritmů a nástrojů umělé inteligence, v rozsahu dovoleném právními předpisy. Pokud nesouhlasíte s přijatým opatřením, můžete prostřednictvím kontaktního místa požádat o jeho přezkoumání pověřenou osobou Lonvity.',
          },
        ],
      },
      {
        number: 9,
        title: 'ODPOVĚDNOST',
        clauses: [
          {
            lead: 'Odpovědnost Lonvity.',
            text: 'Lonvita odpovídá za plnění vlastních povinností souvisejících s poskytováním Služeb v rozsahu stanoveném Smlouvou a právními předpisy.',
          },
          {
            lead: 'Odpovědnost za Akce.',
            text: 'Za organizaci, obsah, konání, průběh, změny, zrušení a bezpečnost Akcí odpovídá příslušný Pořadatel. Lonvita negarantuje uskutečnění Akcí, jejich kvalitu, vhodnost ani správnost informací poskytovaných Pořadateli. Lonvita neodpovídá za újmu vzniklou v souvislosti s Akcemi.',
          },
          {
            lead: 'Jednání třetích osob.',
            text: 'Lonvita neodpovídá za jednání či opomenutí Uživatelů Lonvity, Dobrovolníků, Pořadatelů, Obcí ani dalších osob využívajících Platformu. Lonvita není povinna řešit jejich vzájemné spory ani vyřizovat nároky související s jejich vzájemnými právními vztahy. Tím nejsou dotčeny vlastní zákonné a smluvní povinnosti Lonvity.',
          },
          {
            lead: 'Okolnosti mimo kontrolu Lonvity.',
            text: 'Lonvita neodpovídá za omezení využívání Služeb způsobené vaším zařízením, softwarovým vybavením, internetovým připojením nebo jinými okolnostmi mimo její kontrolu, pokud jsou podle právních předpisů splněny podmínky pro vyloučení její odpovědnosti.',
          },
          {
            lead: 'Individuální ujednání.',
            text: 'Pokud jste s Lonvitou uzavřeli individuální smlouvu o poskytování Služeb, řídí se případná další ujednání o odpovědnosti touto smlouvou.',
          },
          {
            lead: 'Zákonná omezení.',
            text: 'Žádné ustanovení těchto Podmínek nevylučuje ani neomezuje odpovědnost Lonvity nebo vaše práva v rozsahu, ve kterém takové vyloučení či omezení právní předpisy nepřipouštějí.',
          },
        ],
      },
      {
        number: 10,
        title: 'SPOTŘEBITELSKÁ UJEDNÁNÍ',
        clauses: [
          {
            lead: 'Spotřebitel.',
            text: 'Pokud jste fyzickou osobou, která uzavírá Smlouvu mimo rámec své podnikatelské činnosti nebo samostatného výkonu povolání, vystupujete ve vztahu k Lonvitě jako spotřebitel a vztahují se na vás příslušná ustanovení právních předpisů na ochranu spotřebitele.',
          },
          {
            lead: 'Odstoupení od Smlouvy.',
            text: 'Pokud vám jako spotřebiteli vznikne podle právních předpisů právo odstoupit od Smlouvy, můžete jej uplatnit ve lhůtě a za podmínek stanovených těmito předpisy. Odstoupení můžete Lonvitě oznámit prostřednictvím e-mailu nebo na adresu jejího sídla. Pro odstoupení můžete využít formulář, který tvoří Přílohu č. 1 těchto Podmínek.',
          },
          {
            lead: 'Práva z vadného plnění.',
            text: 'Lonvita odpovídá za to, že poskytované Služby odpovídají Smlouvě a zákonným požadavkům. V případě vady máte právo požadovat její odstranění a při splnění podmínek stanovených právními předpisy také odstoupit od Smlouvy nebo požadovat přiměřenou slevu, jsou-li Služby poskytovány za úplatu.',
          },
          {
            lead: 'Reklamace.',
            text: 'Reklamaci Služeb můžete uplatnit prostřednictvím e-mailu info@lonvita.cz nebo na adrese sídla Lonvity. O přijetí a vyřízení reklamace vám vystavíme potvrzení. Reklamaci vyřídíme v přiměřené době s ohledem na povahu Služeb a účel, pro který je využíváte. Reklamace týkající se samotných Akcí uplatňujte u příslušného Pořadatele.',
          },
          {
            lead: 'Mimosoudní řešení sporů.',
            text: 'V případě vzniku spotřebitelského sporu mezi vámi a Lonvitou, který se nepodaří vyřešit vzájemnou dohodou, máte právo obrátit se na Českou obchodní inspekci, se sídlem Gorazdova 1969/24, 120 00 Praha 2, jejíž internetové stránky jsou dostupné na adrese https://coi.gov.cz. Informace o mimosoudním řešení spotřebitelských sporů naleznete na adrese https://adr.coi.cz.',
          },
        ],
      },
      {
        number: 11,
        title: 'DOBA TRVÁNÍ A UKONČENÍ SMLOUVY',
        clauses: [
          {
            lead: 'Doba trvání Smlouvy.',
            text: 'Smlouva se uzavírá na dobu neurčitou, není-li individuálně sjednáno jinak.',
          },
          {
            lead: 'Ukončení Smlouvy z vaší strany.',
            text: 'Smlouvu uzavřenou prostřednictvím Platformy můžete kdykoliv ukončit bez udání důvodu zrušením svého Uživatelského účtu nebo oznámením zaslaným Lonvitě. Ukončením Smlouvy nejsou dotčeny vaše závazky vůči ostatním osobám využívajícím Platformu.',
          },
          {
            lead: 'Omezení poskytování Služeb.',
            text: 'Lonvita je oprávněna v přiměřeném rozsahu dočasně omezit poskytování Služeb, pozastavit Uživatelský účet nebo odebrat jednotlivá uživatelská oprávnění, pokud porušujete tyto Podmínky nebo pokud je takové opatření nezbytné k ochraně bezpečnosti Platformy, práv třetích osob nebo ke splnění právní povinnosti.',
          },
          {
            lead: 'Ukončení Smlouvy ze strany Lonvity.',
            text: 'Lonvita je oprávněna Smlouvu vypovědět s výpovědní dobou 30 dnů. V případě závažného nebo opakovaného porušování těchto Podmínek může Lonvita Smlouvu ukončit i bez výpovědní doby, pokud to umožňují právní předpisy. Při přijímání těchto opatření Lonvita postupuje v souladu s čl. 8 těchto Podmínek, je-li relevantní.',
          },
          {
            lead: 'Důsledky ukončení Smlouvy.',
            text: 'Ukončením Smlouvy zaniká vaše oprávnění využívat Služby poskytované na jejím základě. Tím nejsou dotčena vaše zákonná práva na získání osobních údajů, Obsahu nebo dalších dat ani ustanovení, která mají vzhledem ke své povaze trvat i po ukončení Smlouvy.',
          },
          {
            lead: 'Individuální smlouvy.',
            text: 'Doba trvání a způsob ukončení individuální smlouvy uzavřené s Lonvitou se řídí touto smlouvou. Zrušením Uživatelského účtu Zástupce obce nebo osoby jednající jménem Pořadatele nedochází samo o sobě k ukončení Smlouvy s příslušnou Obcí nebo Pořadatelem.',
          },
        ],
      },
      {
        number: 12,
        title: 'ZÁVĚREČNÁ UJEDNÁNÍ',
        clauses: [
          {
            lead: 'Změny Podmínek.',
            text: 'Lonvita je oprávněna tyto Podmínky v přiměřeném rozsahu měnit zejména z důvodu změn právních předpisů, technologického vývoje, změn rozsahu nebo způsobu poskytování Služeb či potřeby zajištění bezpečnosti Platformy.',
          },
          {
            lead: 'Oznámení změn.',
            text: 'O změně Podmínek vás budeme informovat v textové podobě, zejména prostřednictvím e-mailu, nejméně 30 dnů před její účinností, ledaže právní předpisy umožňují nebo vyžadují kratší lhůtu. Pokud se změnou nesouhlasíte, můžete Smlouvu před nabytím účinnosti změny bezplatně ukončit. Jinak se Smlouva od účinnosti změny řídí novým zněním Podmínek.',
          },
          {
            lead: 'Změny Služeb.',
            text: 'Lonvita je oprávněna měnit poskytované Služby z důvodů uvedených v odst. 12.1 těchto Podmínek. Taková změna pro vás nesmí sama o sobě znamenat dodatečné náklady. Pokud změna nikoliv nevýznamně zhorší přístup spotřebitele ke Službám nebo jejich využívání, Lonvita jej o změně informuje v přiměřeném předstihu v textové podobě. Spotřebitel má v takovém případě právo Smlouvu bezplatně ukončit do 30 dnů od doručení oznámení nebo provedení změny, podle toho, který okamžik nastane později, ledaže mu Lonvita umožní nadále využívat nezměněné Služby bez dodatečných nákladů a vad.',
          },
          {
            lead: 'Komunikace.',
            text: 'Vzájemná komunikace probíhá zejména prostřednictvím Platformy nebo e-mailových adres poskytnutých při uzavření Smlouvy či během jejího trvání.',
          },
          {
            lead: 'Rozhodné právo.',
            text: 'Smlouva a právní vztahy z ní vyplývající se řídí právním řádem České republiky. Tím není dotčena ochrana spotřebitele vyplývající z právních předpisů, od kterých se nelze smluvně odchýlit.',
          },
          {
            lead: 'Oddělitelnost ustanovení.',
            text: 'Pokud se některé ustanovení těchto Podmínek stane neplatným, neúčinným nebo nevymahatelným, nejsou tím dotčena ostatní ustanovení, pokud mohou samostatně obstát.',
          },
          {
            lead: 'Účinnost.',
            text: 'Tyto Podmínky nabývají účinnosti dne 1.1.2027.',
          },
        ],
      },
    ],
  },
  {
    letter: 'B',
    title: 'PODMÍNKY PRO UŽIVATELE LONVITY',
    articles: [
      {
        number: 13,
        title: 'UŽÍVÁNÍ SLUŽEB',
        clauses: [
          {
            lead: 'Rozsah Služeb.',
            text: 'Jako Uživatel Lonvity můžete prostřednictvím Platformy zejména vyhledávat Akce, přihlašovat se na ně, zapojovat se do dobrovolnické činnosti, hodnotit Akce a využívat další dostupné funkce Platformy.',
          },
          {
            lead: 'Dostupnost Služeb.',
            text: 'Některé Služby můžete využívat i bez vytvoření Uživatelského účtu. Pro přihlašování na Akce, zapojení do dobrovolnické činnosti a využívání dalších funkcí vyžadujících registraci je nezbytné mít Uživatelský účet.',
          },
          {
            lead: 'Zapojení do komunitního života.',
            text: 'Prostřednictvím jednoho Uživatelského účtu můžete využívat Služby a účastnit se Akcí ve více Obcích, a to v rozsahu funkcí dostupných v jednotlivých Obcích.',
          },
        ],
      },
      {
        number: 14,
        title: 'AKCE A ÚČAST NA AKCÍCH',
        clauses: [
          {
            lead: 'Podmínky účasti.',
            text: 'Podmínky účasti na Akci, zejména její kapacitu, věková omezení, případné vstupné a další požadavky na účastníky, stanoví příslušný Pořadatel. Před přihlášením na Akci jste povinni se s těmito podmínkami seznámit.',
          },
          {
            lead: 'Přihlášení na Akci.',
            text: 'Prostřednictvím Platformy se můžete přihlásit na Akci v souladu s podmínkami stanovenými Pořadatelem. Přihlášení může podléhat potvrzení ze strany Pořadatele. Lonvita o přijetí či odmítnutí vaší účasti nerozhoduje.',
          },
          {
            lead: 'Odhlášení z Akce.',
            text: 'Pokud se nemůžete zúčastnit Akce, na kterou jste přihlášeni, jste povinni se prostřednictvím Platformy odhlásit nebo omluvit, jakmile se o této skutečnosti dozvíte.',
          },
          {
            lead: 'Změny a zrušení Akce.',
            text: 'O změně nebo zrušení Akce rozhoduje příslušný Pořadatel. Lonvita prostřednictvím Platformy zajišťuje předávání souvisejících oznámení v rozsahu dostupných funkcí a nastavení Platformy.',
          },
          {
            lead: 'Vstupné.',
            text: 'Pokud je účast na Akci zpoplatněna, hradíte vstupné přímo Pořadateli mimo Platformu. Podmínky úhrady vstupného, jeho případného vrácení a další související nároky řešíte přímo s Pořadatelem.',
          },
          {
            lead: 'Průběh Akce.',
            text: 'Při účasti na Akci jste povinni dodržovat právní předpisy, pravidla stanovená Pořadatelem a jeho oprávněné pokyny. Za organizaci a průběh Akce odpovídá příslušný Pořadatel v souladu s čl. 9 těchto Podmínek.',
          },
        ],
      },
      {
        number: 15,
        title: 'EVIDENCE ÚČASTI A HODNOCENÍ',
        clauses: [
          {
            lead: 'Evidence účasti.',
            text: 'Platforma eviduje informace o vaší účasti na Akcích, omluvách a neomluvených absencích. Za účelem usnadnění organizace Akcí a plánování jejich kapacity Platforma automaticky vyhodnocuje tyto informace za posledních šest měsíců a zpřístupňuje související údaje oprávněným Pořadatelům a Zástupcům obcí.',
          },
          {
            lead: 'Individuální potvrzení účasti.',
            text: 'Pokud jste se během posledních šesti měsíců třikrát nebo vícekrát nezúčastnili Akce, na kterou jste byli přihlášeni, aniž byste se omluvili, podléhají vaše další přihlášky na Akce individuálnímu potvrzení příslušného Pořadatele. O vaší účasti rozhoduje Pořadatel, nikoliv Lonvita.',
          },
          {
            lead: 'Hodnocení Akcí.',
            text: 'Prostřednictvím Platformy můžete hodnotit Akce, kterých jste se zúčastnili. Hodnocení a komentáře musí vycházet z vašich skutečných zkušeností a být v souladu s pravidly Obsahu podle čl. 8 těchto Podmínek.',
          },
          {
            lead: 'Nesprávnost údajů.',
            text: 'Pokud se domníváte, že údaje o vaší účasti na Akcích nebo jejich vyhodnocení nejsou správné, můžete se obrátit na příslušného Pořadatele nebo na Lonvitu se žádostí o jejich prověření a případnou opravu.',
          },
        ],
      },
      {
        number: 16,
        title: 'DOBROVOLNICTVÍ',
        clauses: [
          {
            lead: 'Zapojení do dobrovolnické činnosti.',
            text: 'Pokud jste dosáhli věku 15 let, můžete se prostřednictvím Platformy dobrovolně zapojit do skupiny dobrovolníků příslušné Obce, zvolit oblasti svého zájmu a využívat dostupné funkce určené Dobrovolníkům.',
          },
          {
            lead: 'Kontaktování Dobrovolníků.',
            text: 'V souvislosti se zapojením do skupiny dobrovolníků vás mohou kontaktovat příslušná Obec a Pořadatelé, kterým Obec udělila oprávnění ke koordinaci dobrovolnické činnosti, a to v rozsahu dostupných funkcí Platformy a nastaveného sdílení kontaktních údajů.',
          },
          {
            lead: 'Výkon dobrovolnické činnosti.',
            text: 'Podmínky konkrétní dobrovolnické činnosti sjednáváte přímo s příslušným Pořadatelem nebo Obcí. Pokud jste mladší 18 let, můžete se zapojovat pouze do činností přiměřených vašemu věku a schopnostem a za podmínek stanovených právními předpisy, včetně případného souhlasu zákonného zástupce.',
          },
          {
            lead: 'Postavení Lonvity.',
            text: 'Lonvita poskytuje pouze technické nástroje umožňující zapojení do dobrovolnické činnosti a její koordinaci. Zapojením do dobrovolnické činnosti nevzniká mezi vámi a Lonvitou pracovněprávní ani jiný smluvní vztah týkající se výkonu této činnosti.',
          },
          {
            lead: 'Hodnocení dobrovolnické činnosti.',
            text: 'Vaši dobrovolnickou činnost mohou prostřednictvím Platformy hodnotit příslušní Pořadatelé. Pokud s hodnocením nesouhlasíte, můžete požádat příslušného Pořadatele nebo Obec o jeho přezkoumání.',
          },
          {
            lead: 'Ukončení zapojení.',
            text: 'Své zapojení do skupiny dobrovolníků můžete kdykoliv ukončit prostřednictvím Platformy. Tím nejsou dotčeny případné závazky, které jste převzali vůči Pořadateli nebo Obci.',
          },
        ],
      },
    ],
  },
  {
    letter: 'C',
    title: 'PODMÍNKY PRO POŘADATELE A OBCE',
    articles: [
      {
        number: 17,
        title: 'ZÍSKÁNÍ A SPRÁVA UŽIVATELSKÝCH OPRÁVNĚNÍ',
        clauses: [
          {
            lead: 'Získání oprávnění Pořadatele.',
            text: 'Oprávnění využívat Služby určené Pořadatelům vzniká na základě schválení žádosti příslušnou Obcí. O udělení, rozsahu a odebrání tohoto oprávnění rozhoduje příslušná Obec, nikoliv Lonvita. Podáním žádosti nevzniká nárok na její schválení.',
          },
          {
            lead: 'Oprávnění Zástupce obce.',
            text: 'Přístup ke Službám určeným Zástupcům obce je poskytován osobám pověřeným příslušnou Obcí. Obec odpovídá za výběr těchto osob, rozsah jejich oprávnění a včasné odebrání oprávnění osobám, které již nejsou oprávněny jejím jménem jednat.',
          },
          {
            lead: 'Rozsah oprávnění.',
            text: 'Pořadatelé a Zástupci obcí jsou oprávněni využívat jednotlivé funkce Platformy pouze v rozsahu jim udělených oprávnění. Tato oprávnění mohou být omezena zejména územní působností, rozsahem Služeb sjednaných příslušnou Obcí nebo nastavením Platformy. Při zveřejňování Akcí jsou Pořadatelé a Zástupci obcí povinni dodržovat územní omezení stanovená pro příslušnou Obec a zpřístupněná prostřednictvím Platformy.',
          },
          {
            lead: 'Služby poskytované Obcím.',
            text: 'Cena, rozsah a další podmínky poskytování Služeb jednotlivým Obcím se řídí individuálními smlouvami uzavřenými s Lonvitou.',
          },
        ],
      },
      {
        number: 18,
        title: 'ORGANIZACE AKCÍ A DOBROVOLNICKÝCH AKTIVIT',
        clauses: [
          {
            lead: 'Organizace Akcí.',
            text: 'Pořadatel odpovídá za řádnou a bezpečnou organizaci Akcí, které prostřednictvím Platformy zveřejňuje, a za splnění všech souvisejících zákonných povinností, včetně získání potřebných oprávnění, povolení a případného pojištění.',
          },
          {
            lead: 'Informace o Akcích.',
            text: 'Pořadatel je povinen poskytovat pravdivé, úplné a aktuální informace o Akcích, zejména o místě a době jejich konání, podmínkách účasti, případném vstupném a dalších skutečnostech významných pro účastníky. V případě změny nebo zrušení Akce je povinen příslušné informace bez zbytečného odkladu aktualizovat a informovat přihlášené účastníky.',
          },
          {
            lead: 'Účast na Akcích.',
            text: 'Pořadatel odpovídá za stanovení zákonných podmínek účasti na Akcích, správu jejich kapacity a rozhodování o přijetí jednotlivých účastníků. Lonvita poskytuje pouze technické nástroje pro zajištění těchto činností.',
          },
          {
            lead: 'Placené Akce.',
            text: 'Pokud Pořadatel organizuje placené Akce, odpovídá za stanovení a výběr vstupného, splnění informačních povinností vůči spotřebitelům, vyřizování reklamací, případné vracení plateb a plnění souvisejících účetních a daňových povinností.',
          },
          {
            lead: 'Dobrovolnická činnost.',
            text: 'Pořadatel a Obec odpovídají v rozsahu jimi organizované dobrovolnické činnosti za její průběh, vhodnost jednotlivých činností pro Dobrovolníky, zajištění odpovídajících bezpečnostních podmínek a splnění souvisejících zákonných povinností.',
          },
          {
            lead: 'Ochrana nezletilých.',
            text: 'Pokud se Akcí nebo dobrovolnické činnosti účastní osoby mladší 18 let, odpovídá příslušný Pořadatel nebo Obec za zohlednění jejich věku a schopností, zajištění potřebného dohledu a získání souhlasu zákonného zástupce, pokud je vyžadován právními předpisy.',
          },
          {
            lead: 'Postavení a odpovědnost Lonvity.',
            text: 'Lonvita poskytuje výhradně technické nástroje pro organizaci Akcí a dobrovolnických aktivit a nijak se nepodílí na jejich organizaci, zajištění, konání, průběhu ani zabezpečení. Za tyto činnosti odpovídá výhradně příslušný Pořadatel nebo Obec. Lonvita neodpovídá za újmu na životě, zdraví či majetku ani za jinou újmu vzniklou v souvislosti s organizací, konáním nebo účastí na Akcích či výkonem dobrovolnické činnosti, pokud taková újma nevznikla v důsledku porušení vlastních povinností Lonvity.',
          },
        ],
      },
      {
        number: 19,
        title: 'KOMUNIKACE, HODNOCENÍ A PŘEHLEDY',
        clauses: [
          {
            lead: 'Komunikace s Uživateli Lonvity.',
            text: 'Pořadatelé a Obce mohou prostřednictvím Platformy komunikovat s Uživateli Lonvity v rozsahu dostupných funkcí a svých oprávnění. Odpovídají za obsah a zákonnost zasílaných sdělení a za dodržování právních předpisů upravujících elektronickou komunikaci a zasílání obchodních sdělení.',
          },
          {
            lead: 'Evidence účasti a hodnocení.',
            text: 'Pořadatelé a Obce odpovídají za správnost údajů, které prostřednictvím Platformy zaznamenávají v souvislosti s účastí na Akcích a dobrovolnickou činností. Hodnocení musí vycházet ze skutečného průběhu příslušné činnosti a nesmí být svévolné, diskriminační ani jinak protiprávní.',
          },
          {
            lead: 'Přehledy a statistiky.',
            text: 'Přehledy, statistiky a další výstupy poskytované prostřednictvím Platformy mají informativní a podpůrný charakter. Jejich obsah vychází zejména z údajů zaznamenaných na Platformě a nemusí zachycovat veškeré dění v příslušné Obci. Lonvita negarantuje dosažení konkrétní míry zapojení obyvatel ani jiných výsledků v oblasti komunitního života.',
          },
          {
            lead: 'Využívání údajů o účasti.',
            text: 'Údaje o účasti Uživatelů Lonvity na Akcích a jejich vyhodnocení podle čl. 15 těchto Podmínek mohou Pořadatelé a Obce využívat pouze v rozsahu nezbytném pro organizaci Akcí a plánování jejich kapacity. Tyto údaje nesmějí využívat k obecnému hodnocení osob ani k jiným nesouvisejícím účelům.',
          },
        ],
      },
      {
        number: 20,
        title: 'ZPRACOVÁNÍ OSOBNÍCH ÚDAJŮ',
        clauses: [
          {
            lead: 'Postavení Pořadatelů a Obcí.',
            text: 'V rozsahu, ve kterém Pořadatelé nebo Obce určují účely a prostředky zpracování osobních údajů prostřednictvím Platformy, vystupují jako správci osobních údajů a odpovídají za plnění povinností vyplývajících z právních předpisů na ochranu osobních údajů.',
          },
          {
            lead: 'Zpracovatelské podmínky.',
            text: 'Pokud Lonvita zpracovává osobní údaje jménem Pořadatele nebo Obce, řídí se toto zpracování Zpracovatelskými podmínkami. Příslušný správce je povinen přijmout Zpracovatelské podmínky nejpozději před zahájením zpracování osobních údajů jeho jménem, a to elektronicky prostřednictvím Platformy nebo v rámci individuální smlouvy s Lonvitou.',
          },
          {
            lead: 'Nakládání s osobními údaji.',
            text: 'Pořadatelé a Obce jsou povinni nakládat s osobními údaji zpřístupněnými prostřednictvím Platformy pouze v rozsahu svých oprávnění a v souladu s účely, pro které jim byly zpřístupněny, a zajistit jejich ochranu před neoprávněným přístupem, využitím nebo zpřístupněním dalším osobám.',
          },
          {
            lead: 'Vlastní zpracování Lonvity.',
            text: 'Informace o zpracování osobních údajů, při kterém Lonvita vystupuje jako správce osobních údajů, jsou uvedeny v Zásadách ochrany osobních údajů.',
          },
        ],
      },
      {
        number: 21,
        title: 'ZVLÁŠTNÍ UJEDNÁNÍ PRO PODNIKAJÍCÍ POŘADATELE',
        clauses: [
          {
            lead: 'Působnost.',
            text: 'Tento článek se vztahuje na Pořadatele, kteří prostřednictvím Platformy nabízejí své služby spotřebitelům v rámci podnikatelské činnosti, a to v rozsahu působnosti nařízení P2B.',
          },
          {
            lead: 'Řazení Akcí.',
            text: 'Hlavními parametry určujícími pořadí zobrazovaných Akcí jsou datum, kategorie a místo konání. Lonvita zobrazuje akce z vybrané obce, případně mikroregionu a uživatel má možnost filtrovat dle data a kategorie. Lonvita neumožňuje ovlivnit pořadí Akcí za úplatu.',
          },
          {
            lead: 'Rovné podmínky.',
            text: 'Lonvita prostřednictvím Platformy nenabízí vlastní Akce ani nezvýhodňuje Akce osob, které ovládá. Lonvita neomezuje Pořadatele v nabízení Akcí prostřednictvím jiných služeb, a to ani za odlišných podmínek.',
          },
          {
            lead: 'Další služby a distribuční kanály.',
            text: 'Lonvita nenabízí v souvislosti s přihlášením na Akce doplňkové zboží ani služby a nezpřístupňuje nabídky Pořadatelů prostřednictvím dalších distribučních kanálů nebo partnerských programů mimo Platformu.',
          },
          {
            lead: 'Přístup k údajům.',
            text: 'Pořadatel má prostřednictvím Platformy přístup k údajům o vlastních Akcích, jejich účastnících, evidenci účasti a hodnocení, a to v rozsahu svých oprávnění. Nemá přístup k neveřejným údajům ostatních Pořadatelů. Lonvita má přístup k údajům v rozsahu nezbytném pro poskytování Služeb a v souladu se Zásadami ochrany osobních údajů a Zpracovatelskými podmínkami. Údaje mohou být zpřístupněny příslušné Obci a poskytovatelům služeb, které Lonvita využívá k zajištění fungování Platformy. Lonvita neposkytuje neveřejné údaje Pořadatelů třetím osobám pro jejich vlastní obchodní účely. Po ukončení poskytování Služeb určených Pořadateli zaniká jeho oprávnění přistupovat k údajům zpřístupněným v rámci této role, s výjimkou práv na jejich získání podle Smlouvy a právních předpisů.',
          },
          {
            lead: 'Omezení a ukončení poskytování Služeb.',
            text: 'Pokud Lonvita omezí nebo pozastaví poskytování Služeb Pořadateli z důvodů uvedených v těchto Podmínkách, sdělí mu důvody tohoto rozhodnutí v textové podobě nejpozději při nabytí jeho účinnosti. V případě ukončení poskytování Služeb jako celku sdělí Lonvita Pořadateli důvody nejméně 30 dnů předem. Výjimky z těchto povinností se řídí příslušnými právními předpisy.',
          },
          {
            lead: 'Změny Podmínek.',
            text: 'Při změnách Podmínek podle čl. 12 poskytne Lonvita Pořadateli delší oznamovací lhůtu, pokud je nezbytná k provedení potřebných technických nebo obchodních úprav. Pořadatel má právo Smlouvu ukončit před uplynutím oznamovací lhůty, přičemž k jejímu ukončení dojde nejpozději do 15 dnů od doručení oznámení o navrhované změně, neuplatní-li se kratší lhůta. Změny Podmínek nemají zpětnou účinnost, s výjimkou případů dovolených právními předpisy.',
          },
        ],
      },
      {
        number: 22,
        title: 'PŘENOSITELNOST DAT A ZMĚNA POSKYTOVATELE',
        clauses: [
          {
            lead: 'Působnost.',
            text: 'V rozsahu, ve kterém Služby představují služby zpracování dat podle Data Act, se změna poskytovatele těchto Služeb a přenos dat řídí tímto článkem a příslušnými ustanoveními Data Act.',
          },
          {
            lead: 'Právo na přenos dat.',
            text: 'Pořadatel může požádat o přechod k jinému poskytovateli obdobných služeb, přenos exportovatelných dat a digitálních aktiv do vlastní infrastruktury nebo jejich výmaz. Žádost může zaslat na e-mail info@lonvita.cz. Při změně poskytovatele je povinen poskytnout Lonvitě potřebné informace a součinnost.',
          },
          {
            lead: 'Rozsah exportovatelných dat.',
            text: 'Export zahrnuje následující kategorie dat a digitálních aktiv, k jejichž získání je Pořadatel oprávněn podle Data Act a dalších právních předpisů:',
            items: [
              'identifikační a kontaktní údaje Pořadatele, údaje o jeho organizaci a nastavení;',
              'údaje o Akcích, jejich obsahu, organizaci a podmínkách účasti;',
              'údaje o přihlášených účastnících, přihláškách, docházce, omluvách a hodnocení Akcí;',
              'údaje související s koordinací, evidencí a hodnocením dobrovolnické činnosti;',
              'Obsah vložený Pořadatelem, včetně fotografií, dokumentů a dalších souborů;',
              'údaje o komunikaci uskutečněné prostřednictvím Platformy;',
              'přehledy, statistiky a další výstupy vytvořené v souvislosti s využíváním Služeb Pořadatelem;',
              'související metadata potřebná pro další využití exportovaných dat.',
            ],
          },
          {
            lead: 'Data vyloučená z exportu.',
            text: 'Export nezahrnuje zdrojový kód Platformy, interní algoritmy, interní konfiguraci softwarové a serverové infrastruktury, přístupové a bezpečnostní klíče ani interní technické, diagnostické a bezpečnostní záznamy, pokud jsou chráněny právy duševního vlastnictví nebo obchodním tajemstvím Lonvity či třetích osob a jejich vyloučení je přípustné podle Data Act. Vyloučením těchto dat nesmí být znemožněn ani nepřiměřeně omezen přenos exportovatelných dat.',
          },
          {
            lead: 'Postup a lhůty.',
            text: 'Výpovědní lhůta pro účely změny poskytovatele nebo přenosu dat nepřesáhne dva měsíce od doručení žádosti Pořadatele. Po jejím uplynutí následuje přechodné období nepřesahující 30 kalendářních dnů, během něhož Smlouva zůstává v platnosti. Pokud tuto lhůtu nelze z technických důvodů dodržet, Lonvita o tom Pořadatele do 14 pracovních dnů od doručení žádosti informuje, uvede důvody a stanoví náhradní přechodné období nepřesahující sedm měsíců. Pořadatel má právo přechodné období jednou prodloužit o dobu odpovídající jeho potřebám.',
          },
          {
            lead: 'Součinnost Lonvity.',
            text: 'V průběhu přechodného období Lonvita poskytne Pořadateli a jím pověřeným osobám přiměřenou součinnost při změně poskytovatele a přenosu dat, včetně potřebných informací a informací o známých rizicích pro kontinuitu poskytování Služeb. Lonvita zajistí s náležitou péčí kontinuitu poskytování Služeb a přijme odpovídající opatření k zabezpečení dat. Export bude poskytnut ve strukturovaném, běžně používaném a strojově čitelném formátu. Konkrétní formát a bezpečný způsob předání dat určí Lonvita s ohledem na povahu exportovaných dat, technické možnosti a požadavky právních předpisů, nedohodnou-li se strany jinak.',
          },
          {
            lead: 'Ukončení Smlouvy a výmaz dat.',
            text: 'Smlouva v rozsahu Služeb, kterých se změna poskytovatele týká, skončí úspěšným dokončením změny poskytovatele nebo uplynutím příslušné výpovědní lhůty, pokud Pořadatel namísto přenosu požádal o výmaz dat. O ukončení Smlouvy Lonvita Pořadatele informuje. Po skončení přechodného období umožní Lonvita Pořadateli získat exportovatelná data ještě po dobu nejméně 30 kalendářních dnů. Po úspěšném dokončení změny poskytovatele a uplynutí této doby budou příslušná data vymazána v souladu s Data Act, Zpracovatelskými podmínkami a dalšími právními předpisy. Tím není dotčeno další využívání Platformy prostřednictvím Uživatelského účtu v jiných uživatelských rolích.',
          },
          {
            lead: 'Poplatky.',
            text: 'Lonvita za změnu poskytovatele neúčtuje žádné poplatky.',
          },
          {
            lead: 'Obce.',
            text: 'Pravidla pro export dat a změnu poskytovatele ve vztahu ke Službám poskytovaným Obcím jsou upravena v čl. 13 Smlouvy o poskytování služeb platformy Lonvita.',
          },
        ],
      },
    ],
  },
]

export const TERMS_ANNEX: { title: string; lines: string[] } = {
  title: 'PŘÍLOHA Č. 1 – FORMULÁŘ PRO ODSTOUPENÍ OD SMLOUVY',
  lines: [
    'Tento formulář vyplňte a odešlete pouze v případě, že jakožto spotřebitel chcete odstoupit od Smlouvy.',
    'Adresát:',
    'Lonvita platform s.r.o.\nIČO: 29995001\nMakovského 1558/11\n591 01 Žďár nad Sázavou 7\ninfo@lonvita.cz',
    'Oznamuji, že tímto odstupuji od smlouvy o poskytování služeb platformy Lonvita.',
    'Datum uzavření smlouvy:',
    '.........................................................................',
    'Jméno a příjmení spotřebitele:',
    '.........................................................................',
    'Adresa spotřebitele:',
    '.........................................................................',
    'Datum:',
    '.........................................................................',
    'Podpis spotřebitele (pouze pokud je formulář zasílán v listinné podobě):',
    '.........................................................................',
  ],
}
