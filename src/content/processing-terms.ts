import type { LegalArticle } from './legal-text'

/**
 * Zpracovatelské podmínky platformy Lonvita — the full text, word for word (the source is the lawyers'
 * "Lonvita - Zpracovatelské podmínky.docx"). A change of the text is a new version
 * (PROCESSING_TERMS_VERSION in lib/legal), announced 30 days ahead (čl. 8 odst. 4).
 */
export const PROCESSING_TERMS: LegalArticle[] = [
  {
    number: 1,
    title: 'ÚVODNÍ USTANOVENÍ',
    clauses: [
      {
        lead: 'Vztah ke Smlouvě.',
        text: 'Tyto zpracovatelské podmínky (dále jako „Zpracovatelské podmínky“) upravují zpracování osobních údajů společností Lonvita platform s.r.o. (dále jako „Zpracovatel“) jménem Obce, samostatného Pořadatele nebo osoby, jejímž jménem Pořadatel jedná, pokud při příslušném zpracování vystupují jako správce osobních údajů (dále jako „Správce“). Zpracovatel a Správce jsou dále společně označováni jako „Strany“ a jednotlivě jako „Strana“.',
        after: [
          'Zpracovatelské podmínky jsou nedílnou součástí smluvního vztahu mezi Stranami založeného Smlouvou o poskytování služeb nebo přijetím Podmínek užívání a těchto Zpracovatelských podmínek (dále jako „Smlouva“). Pojmy s velkými počátečními písmeny mají stejný význam jako v Podmínkách užívání nebo Smlouvě o poskytování služeb, pokud není dále stanoveno jinak.',
        ],
      },
      {
        lead: 'Vztah k právním předpisům.',
        text: 'Strany uzavírají tyto Zpracovatelské podmínky ve smyslu čl. 28 odst. 3 nařízení Evropského parlamentu a Rady (EU) 2016/679 (dále jako „GDPR“) a zákona č. 110/2019 Sb., o zpracování osobních údajů.',
      },
      {
        lead: 'Pověření ke zpracování.',
        text: 'Správce pověřuje Zpracovatele zpracováním osobních údajů v rozsahu nezbytném pro poskytování sjednaných Služeb. Pověření zahrnuje údaje zpřístupněné Správcem i údaje, které Zpracovatel jménem Správce získává nebo vytváří při poskytování Služeb.',
      },
      {
        lead: 'Samostatné postavení Zpracovatele.',
        text: 'Zpracovatelské podmínky se nevztahují na zpracování osobních údajů, při kterém Lonvita vystupuje jako samostatný správce osobních údajů, zejména při správě Uživatelských účtů a zpracování pro vlastní účely. Informace o tomto zpracování jsou uvedeny v Zásadách ochrany osobních údajů. Rozhodující je skutečné postavení Stran při konkrétním zpracování.',
      },
      {
        lead: 'Více Správců.',
        text: 'Jsou-li Služby poskytovány více Správcům, vztahují se Zpracovatelské podmínky na každého z nich samostatně v rozsahu zpracování prováděného jeho jménem. Osoba přijímající Zpracovatelské podmínky jménem Správce musí být k takovému jednání oprávněna.',
      },
    ],
  },
  {
    number: 2,
    title: 'ÚLOHY A POKYNY PRO ZPRACOVÁNÍ ÚDAJŮ',
    clauses: [
      {
        lead: 'Pokyny ke zpracování.',
        text: 'Zpracovatel zpracovává osobní údaje pouze na základě doložených pokynů Správce, včetně pokynů týkajících se předávání osobních údajů mimo Evropský hospodářský prostor. Pokyny jsou obsaženy ve Smlouvě, těchto Zpracovatelských podmínkách, nastavení a úkonech provedených oprávněnými osobami Správce na Platformě nebo v následných písemných pokynech Správce, včetně e-mailů.',
        after: [
          'Zpracování nad rámec těchto pokynů je přípustné pouze tehdy, pokud je vyžaduje právo Evropské unie nebo členského státu vztahující se na Zpracovatele. O takovém požadavku Zpracovatel Správce předem informuje, pokud mu to právní předpisy z důležitých důvodů veřejného zájmu nezakazují.',
        ],
      },
      {
        lead: 'Nezákonný pokyn.',
        text: 'Zpracovatel bezodkladně upozorní Správce, pokud podle jeho názoru některý pokyn porušuje předpisy o ochraně osobních údajů. Do vyjasnění může pozastavit plnění dotčeného pokynu. Ostatní povinnosti plní Zpracovatel nadále.',
      },
      {
        lead: 'Pokyny nad rámec Služeb.',
        text: 'Vyžaduje-li pokyn Správce činnosti nad rámec sjednaného rozsahu Služeb nebo individuální technické úpravy Platformy, mohou Strany sjednat podmínky jejich provedení, včetně případné odměny. Tím nejsou dotčeny povinnosti Zpracovatele vyplývající z GDPR a těchto Zpracovatelských podmínek.',
      },
    ],
  },
  {
    number: 3,
    title: 'PŘEDMĚT ZPRACOVÁNÍ, KATEGORIE SUBJEKTŮ ÚDAJŮ A TYP OSOBNÍCH ÚDAJŮ',
    clauses: [
      {
        lead: 'Předmět zpracování a typy osobních údajů.',
        text: 'Předmětem zpracování jsou osobní údaje zpracovávané jménem Správce při využívání Platformy, zejména:',
        items: [
          'identifikační údaje, zejména jméno, příjmení, datum narození, pohlaví nebo oslovení, profilová fotografie a domovská obec;',
          'kontaktní údaje, zejména e-mail, telefonní číslo a kontaktní údaje Pořadatelů a Dobrovolníků;',
          'údaje související s Akcemi, zejména přihlášky a jejich stav, docházka, omluvy, ukazatele spolehlivosti, hodnocení a komentáře;',
          'údaje související s dobrovolnickou činností, zejména oblasti zájmu, členství ve skupinách Dobrovolníků, nabídky pomoci, pozvánky, odpracované hodiny a hodnocení;',
          'údaje o Pořadatelích, jejich organizacích, žádostech o udělení oprávnění, udělených oprávněních a organizovaných Akcích;',
          'údaje o Zástupcích obcí a dalších oprávněných osobách Správce, zejména jejich identifikační a kontaktní údaje, uživatelská oprávnění a záznamy o jejich činnosti a rozhodnutích;',
          'obsah komunikace, notifikace, údaje o nastavení sdílení údajů a další údaje obsažené v Obsahu vloženém Správcem nebo zpracovávaném jeho jménem;',
          'technické a provozní údaje, auditní záznamy, metadata a údaje potřebné pro vytváření přehledů, statistik, reportů a exportů.',
        ],
        after: [
          'Konkrétní rozsah zpracování odpovídá postavení Správce, sjednaným Službám, využívaným funkcionalitám a oprávněním na Platformě.',
        ],
      },
      {
        lead: 'Kategorie subjektů údajů.',
        text: 'Subjekty údajů jsou zejména:',
        items: [
          'Uživatelé Lonvity, včetně obyvatel Obcí a účastníků Akcí;',
          'Dobrovolníci a osoby zapojené do dobrovolnické činnosti;',
          'Pořadatelé, žadatelé o oprávnění Pořadatele a osoby jednající jejich jménem;',
          'Zástupci obcí, zaměstnanci, spolupracovníci a další oprávněné nebo kontaktní osoby Správce;',
          'další fyzické osoby, jejichž osobní údaje jsou oprávněně obsaženy v Obsahu zpracovávaném jménem Správce.',
        ],
      },
      {
        lead: 'Vyloučené údaje.',
        text: 'Zpracovatel není pověřen cíleným zpracováním zvláštních kategorií osobních údajů podle čl. 9 GDPR ani údajů podle čl. 10 GDPR. Správce není oprávněn využívat Platformu k takovému zpracování, nebylo-li výslovně sjednáno jinak. Pokud jsou takové údaje do Platformy vloženy v rozporu s těmito Zpracovatelskými podmínkami, Zpracovatel po jejich zjištění informuje Správce a postupuje podle jeho zákonných pokynů. Tím nejsou dotčeny povinnosti Zpracovatele podle právních předpisů.',
      },
    ],
  },
  {
    number: 4,
    title: 'POVAHA A ÚČEL ZPRACOVÁNÍ',
    clauses: [
      {
        lead: 'Povaha zpracování.',
        text: 'Zpracovatel zpracovává osobní údaje převážně automatizovaně v elektronické formě, zejména jejich získáváním, zaznamenáváním, ukládáním, tříděním, vyhledáváním, zpřístupňováním oprávněným osobám, aktualizací, předáváním, zálohováním, exportem, anonymizací a výmazem.',
      },
      {
        lead: 'Účel zpracování.',
        text: 'Účelem zpracování je umožnit Správci využívání Platformy a jejích funkcionalit, zejména:',
        items: [
          'organizaci Akcí, správu přihlášek, evidenci účasti a hodnocení Akcí;',
          'koordinaci dobrovolnické činnosti, správu skupin Dobrovolníků, evidenci a hodnocení jejich činnosti;',
          'komunikaci s Uživateli Lonvity, účastníky Akcí, Dobrovolníky a dalšími oprávněnými osobami;',
          'vytváření přehledů, statistik, reportů a exportů;',
          'zajištění provozu, technické podpory a zabezpečení údajů zpracovávaných jménem Správce;',
          'poskytování sjednaných Doplňkových služeb, zejména zasílání SMS zpráv a automatizovaného načítání informací o Akcích z veřejně dostupných zdrojů, a plnění dalších doložených pokynů Správce.',
        ],
        after: [
          'Je-li Správcem Obec, zahrnuje účel zpracování rovněž schvalování Pořadatelů a správu jejich oprávnění, správu komunitních aktivit na území Obce, komunikaci s obyvateli a spolupráci s dalšími Obcemi ve sjednaném rozsahu.',
        ],
      },
      {
        lead: 'Zákaz jiného použití.',
        text: 'Zpracovatel nesmí osobní údaje zpracovávané jménem Správce využívat pro vlastní marketing ani jiné vlastní účely. Zpracovatel je oprávněn provádět anonymizaci osobních údajů na základě doložených pokynů Správce. Na následné využívání skutečně anonymních údajů se Zpracovatelské podmínky nevztahují.',
      },
      {
        lead: 'Nové funkcionality.',
        text: 'Pokud poskytování nové funkcionality nebo Služby vyžaduje zpracování osobních údajů nad rámec těchto Zpracovatelských podmínek, bude příslušný rozsah, povaha a účel zpracování sjednán před zahájením takového zpracování.',
      },
    ],
  },
  {
    number: 5,
    title: 'DOBA ZPRACOVÁNÍ',
    clauses: [
      {
        lead: 'Doba zpracování osobních údajů.',
        text: 'Zpracování probíhá po dobu poskytování příslušných Služeb podle Smlouvy a následně pouze v rozsahu nezbytném pro předání, export nebo výmaz osobních údajů. Správce odpovídá za stanovení přiměřené doby uchovávání osobních údajů a může Zpracovateli uložit jejich opravu, omezení zpracování nebo výmaz.',
      },
      {
        lead: 'Skončení zpracování.',
        text: 'Po skončení poskytování příslušných Služeb Zpracovatel podle volby Správce osobní údaje vrátí nebo vymaže a odstraní jejich zbývající kopie, včetně kopií u dalších zpracovatelů. Postup a lhůty předání, exportu a výmazu údajů se řídí Smlouvou a příslušnými právními předpisy, zejména GDPR a Data Act.',
        after: [
          'Nesdělí-li Správce jinak, postupuje Zpracovatel podle sjednaného režimu exportu dat při skončení Smlouvy. Na žádost Správce Zpracovatel splnění povinnosti výmazu potvrdí.',
          'Zpracovatel provede výmaz osobních údajů z produkčního prostředí bez zbytečného odkladu, nejpozději do 30 dnů od okamžiku, kdy podle Smlouvy, pokynů Správce a příslušných právních předpisů nastanou podmínky pro jejich výmaz, nestanoví-li Smlouva, pokyny Správce nebo právní předpisy kratší lhůtu. Výmaz záložních kopií se řídí odst. 5.3 těchto Zpracovatelských podmínek.',
          'Výjimkou jsou údaje, jejichž další uložení vyžaduje právo Evropské unie nebo členského státu. Zpracovatel Správci sdělí důvod a dobu jejich uchovávání a omezí jejich použití na tento zákonný účel.',
        ],
      },
      {
        lead: 'Záložní kopie.',
        text: 'Osobní údaje obsažené v záložních kopiích budou odstraněny v rámci pravidelného cyklu zálohování, nejpozději do 90 dnů od jejich výmazu z produkčního prostředí, nestanoví-li právní předpisy nebo Smlouva kratší lhůtu. Do jejich odstranění budou odpovídajícím způsobem zabezpečeny a nebudou využívány k jiným účelům než k nezbytné obnově systému. Při obnově systému Zpracovatel zajistí opětovné provedení příslušného výmazu.',
      },
      {
        lead: 'Zachování Uživatelských účtů.',
        text: 'Skončením Smlouvy nedochází k výmazu osobních údajů, které Lonvita zpracovává jako samostatný správce na vlastním právním základě. Oprávnění a vazby Uživatelských účtů související se zpracováním jménem Správce budou v odpovídajícím rozsahu ukončeny.',
      },
    ],
  },
  {
    number: 6,
    title: 'PRÁVA A POVINNOSTI STRAN',
    clauses: [
      {
        lead: 'Povinnosti Zpracovatele.',
        text: 'Zpracovatel se zavazuje, že:',
        items: [
          'osobní údaje zabezpečí podle čl. 7 těchto Zpracovatelských podmínek;',
          'umožní přístup pouze osobám, které jej potřebují pro poskytování Služeb a jsou zavázány k mlčenlivosti nebo podléhají zákonné povinnosti mlčenlivosti;',
          'zajistí poučení oprávněných osob a dodržování pokynů Správce;',
          's přihlédnutím k povaze zpracování a dostupným informacím poskytne Správci potřebnou součinnost při plnění povinností podle čl. 32 až 36 GDPR;',
          'poskytne Správci informace potřebné k doložení plnění povinností podle čl. 28 GDPR;',
          'povede záznamy o činnostech zpracování v rozsahu vyžadovaném právními předpisy.',
        ],
      },
      {
        lead: 'Žádosti subjektů údajů.',
        text: 'Obdrží-li Zpracovatel žádost týkající se výkonu práv subjektu údajů ve vztahu ke zpracování jménem Správce, předá ji bez zbytečného odkladu Správci. Bez jeho pokynu ji věcně nevyřizuje, ledaže mu to ukládá právní předpis.',
        after: [
          'Zpracovatel poskytne Správci s přihlédnutím k povaze zpracování potřebnou součinnost prostřednictvím vhodných technických a organizačních opatření tak, aby mohl Správce žádost vyřídit v zákonné lhůtě.',
        ],
      },
      {
        lead: 'Obecné povolení k zapojení dalších zpracovatelů.',
        text: 'Správce uděluje Zpracovateli obecné písemné povolení k zapojení dalších zpracovatelů za podmínek tohoto článku. Zpracovatel jim smluvně uloží stejné povinnosti ochrany osobních údajů, jaké vyplývají z těchto Zpracovatelských podmínek, a ověří jejich dostatečné záruky. Za plnění jejich povinností vůči Správci odpovídá v souladu s čl. 28 odst. 4 GDPR.',
      },
      {
        lead: 'Seznam dalších zpracovatelů.',
        text: 'Zpracovatel je oprávněn v rozsahu potřebném pro poskytování příslušných Služeb využívat následující další zpracovatele:',
        table: {
          head: ['Další zpracovatel', 'Účel zapojení'],
          rows: [
            ['Vercel Inc.', 'Hosting a provoz Platformy'],
            ['Databricks, Inc. (Neon)', 'Databázové služby'],
            ['Upstash, Inc.', 'Fronty úloh a jejich zpracování'],
            ['Railway Corporation', 'Zpracování úloh na pozadí'],
            ['Cloudflare, Inc.', 'Úložiště souborů, exportů, záloh a auditních záznamů'],
            ['GitHub, Inc. a GitHub B.V.', 'Automatizované zálohování a testování obnovy'],
            ['Plus Five Five, Inc. (Resend)', 'Odesílání servisních e-mailů'],
            ['TOPefekt s.r.o. (BulkGate)', 'Odesílání SMS zpráv'],
            ['Functional Software, Inc. (Sentry)', 'Monitoring a evidence technických chyb'],
            ['Discord Netherlands B.V. (Discord)', 'Interní provozní upozornění'],
            ['Anthropic Ireland, Limited (Anthropic)', 'Načítání Akcí z veřejně dostupných zdrojů'],
          ],
        },
        after: [
          'Zpracovatel vede aktuální seznam dalších zpracovatelů, včetně dalších článků zpracovatelského řetězce, jejich identifikačních údajů a obecného popisu zpracování. Zpracovatel tyto informace zpřístupňuje Správci před zahájením zpracování a průběžně je aktualizuje.',
        ],
      },
      {
        lead: 'Námitky proti dalším zpracovatelům.',
        text: 'O zamýšleném zapojení nebo nahrazení dalšího zpracovatele informuje Zpracovatel Správce e-mailem alespoň 30 dnů předem, pokud Správce písemně nepřipustí kratší dobu. Správce je oprávněn do 14 dnů od doručení oznámení vznést odůvodněnou námitku týkající se ochrany osobních údajů.',
        after: [
          'V případě námitky Strany vynaloží přiměřené úsilí k nalezení vhodného řešení. Do jejího vyřešení Zpracovatel dotčenému dalšímu zpracovateli osobní údaje Správce nezpřístupní.',
          'Není-li možné námitku vyřešit a poskytování dotčených Služeb bez zapojení dalšího zpracovatele není přiměřeně možné, je každá ze Stran oprávněna Smlouvu v rozsahu dotčených Služeb vypovědět s výpovědní dobou jednoho měsíce. Tím nejsou dotčena práva Správce na export údajů, změnu poskytovatele a ukončení zpracování podle Smlouvy a právních předpisů.',
        ],
      },
      {
        lead: 'Audit.',
        text: 'Zpracovatel poskytne Správci všechny informace potřebné k doložení plnění povinností podle čl. 28 GDPR a umožní kontrolu, včetně auditu nebo inspekce, prováděnou Správcem nebo jím pověřeným auditorem. Při kontrole poskytne potřebnou součinnost.',
      },
      {
        lead: 'Žádost o audit.',
        text: 'Správce oznámí Zpracovateli zamýšlený audit alespoň 30 dnů předem. Běžný audit se provádí zpravidla nejvýše jednou za kalendářní rok, v pracovní době a způsobem, který nepřiměřeně nenarušuje provoz Platformy.',
        after: [
          'Strany dohodnou termín, rozsah a bezpečnostní pravidla kontroly. Nedohoda nesmí kontrolu znemožnit nebo nepřiměřeně odložit. Uvedená omezení se neuplatní zejména při porušení zabezpečení osobních údajů, důvodném podezření na porušení povinností, požadavku dozorového úřadu nebo jiné zákonné potřebě kontroly.',
        ],
      },
      {
        lead: 'Osoba auditora.',
        text: 'Zpracovatel může vznést odůvodněnou námitku proti auditorovi, který není dostatečně kvalifikovaný či nezávislý nebo je jeho přímým konkurentem. Správce v takovém případě pověří jiného vhodného auditora nebo kontrolu provede sám.',
      },
      {
        lead: 'Rozsah auditu.',
        text: 'Kontrola se omezuje na informace, dokumenty a systémy související se zpracováním osobních údajů jménem Správce. Strany zajistí ochranu údajů ostatních zákazníků, důvěrných informací a obchodního tajemství. Zpracovatel může plnění povinností nejprve doložit dostupnou dokumentací. Není-li dokumentace dostatečná, umožní odpovídající další ověření, včetně inspekce.',
      },
      {
        lead: 'Povinnosti Správce.',
        text: 'Správce odpovídá za zákonnost účelů a pokynů ke zpracování, existenci odpovídajícího právního důvodu, informování subjektů údajů, stanovení doby uchovávání údajů a vyřizování práv subjektů údajů.',
        after: [
          'Správce dále odpovídá za správu oprávnění osob jednajících jeho jménem, zabezpečení jejich přístupových údajů a ochranu osobních údajů, které získá nebo exportuje z Platformy. Při sdílení údajů s dalšími Správci odpovídá za zákonnost takového sdílení a případné splnění povinností společných správců podle čl. 26 GDPR.',
        ],
      },
      {
        lead: 'Náklady spojené s plněním Zpracovatelských podmínek.',
        text: 'Běžná součinnost Zpracovatele podle těchto Zpracovatelských podmínek je zahrnuta v poskytovaných Službách. Správce nese vlastní náklady auditu a přiměřené, účelně vynaložené náklady Zpracovatele na jeho provedení, ledaže audit prokáže podstatné porušení povinností Zpracovatele.',
        after: [
          'Zvláštní odměnu za individuální technické úpravy nebo jiné nadstandardní činnosti lze sjednat předem písemnou dohodou Stran. Poskytnutí zákonem vyžadované součinnosti nelze podmínit sjednáním nebo úhradou další odměny. Náklady spojené s kontrolou nesmějí nepřiměřeně omezovat výkon kontrolních práv Správce podle GDPR.',
        ],
      },
      {
        lead: 'Zpracování mimo EHP.',
        text: 'Správce pověřuje Zpracovatele předáváním osobních údajů mimo Evropský hospodářský prostor v rozsahu nezbytném pro zapojení dalších zpracovatelů podle tohoto článku. Zpracovatel zajistí splnění podmínek kapitoly V GDPR, zejména využitím příslušného rozhodnutí o odpovídající ochraně nebo standardních smluvních doložek a případných doplňujících ochranných opatření. Samotné pověření Správce nenahrazuje splnění těchto požadavků.',
      },
      {
        lead: 'Kontaktní údaje.',
        text: 'Správce nebo jeho pověřenec pro ochranu osobních údajů může Zpracovatele kontaktovat prostřednictvím e-mailu info@lonvita.cz. Zpracovatel komunikuje se Správcem prostřednictvím kontaktních údajů poskytnutých Správcem v souvislosti se Smlouvou.',
      },
    ],
  },
  {
    number: 7,
    title: 'ZABEZPEČENÍ OSOBNÍCH ÚDAJŮ',
    clauses: [
      {
        lead: 'Závazek zabezpečit osobní údaje.',
        text: 'Zpracovatel přijme a po dobu zpracování udržuje vhodná technická a organizační opatření odpovídající rizikům podle čl. 32 GDPR, zejména proti neoprávněnému přístupu, změně, ztrátě, zničení nebo zneužití osobních údajů. Při stanovení těchto opatření přihlíží ke stavu techniky, nákladům na jejich provedení, povaze, rozsahu, kontextu a účelům zpracování a souvisejícím rizikům.',
      },
      {
        lead: 'Konkrétní opatření.',
        text: 'Zpracovatel zajišťuje zejména:',
        items: [
          'řízení přístupu k osobním údajům prostřednictvím individuálních uživatelských účtů a oprávnění odpovídajících jednotlivým uživatelským rolím;',
          'logické oddělení údajů jednotlivých Správců a jejich zpřístupňování pouze v rozsahu sjednaných Služeb, příslušných oprávnění a doložených pokynů;',
          'omezení přístupu osob jednajících za Zpracovatele na nezbytný rozsah, pravidelnou kontrolu jejich oprávnění a odebrání nepotřebných přístupů;',
          'šifrovaný přenos osobních údajů, odpovídající ochranu uložených údajů a bezpečné ukládání přihlašovacích údajů;',
          'zaznamenávání relevantních administrátorských, provozních a bezpečnostních událostí a ochranu auditních záznamů;',
          'pravidelné zálohování, ochranu záložních kopií a ověřování schopnosti obnovy dostupnosti osobních údajů;',
          'monitoring provozu Platformy, ochranu před neoprávněným přístupem a automatizovanými útoky, bezpečnostní aktualizace a odstraňování zjištěných zranitelností;',
          'oddělení vývojového a produkčního prostředí a omezení využívání skutečných osobních údajů při vývoji a testování;',
          'poučení oprávněných osob, závazky mlčenlivosti a postupy pro předcházení bezpečnostním incidentům a jejich řešení;',
          'pravidelné hodnocení účinnosti zavedených opatření a odstraňování zjištěných nedostatků.',
        ],
        after: [
          'Zpracovatel je oprávněn uvedená opatření průběžně aktualizovat a nahrazovat jinými odpovídajícími opatřeními, pokud tím nedojde ke snížení celkové úrovně ochrany osobních údajů.',
        ],
      },
      {
        lead: 'Bezpečnostní incidenty.',
        text: 'Zpracovatel oznámí Správci porušení zabezpečení osobních údajů zpracovávaných jeho jménem bez zbytečného odkladu, nejpozději do 48 hodin od okamžiku, kdy se o něm dozví. Oznámení obsahuje dostupné informace o povaze události, dotčených údajích a subjektech údajů, pravděpodobných následcích, přijatých nebo navrhovaných opatřeních a kontaktní osobě.',
        after: [
          'Oznámení zahrnuje rovněž další dostupné informace potřebné pro splnění povinností Správce podle čl. 33 odst. 3 GDPR, zejména přibližný počet dotčených subjektů údajů a záznamů osobních údajů, jsou-li tyto informace dostupné.',
          'Nejsou-li všechny informace dostupné současně, Zpracovatel je doplní postupně bez zbytečného odkladu. Zpracovatel přijme odpovídající opatření k omezení následků incidentu a poskytne Správci potřebnou součinnost při plnění povinností podle čl. 33 a 34 GDPR.',
        ],
      },
      {
        lead: 'Odpovědnost za újmu.',
        text: 'Odpovědnost Stran za porušení těchto Zpracovatelských podmínek se řídí Smlouvou a příslušnými právními předpisy. Ve vztahu mezi Stranami se v rozsahu dovoleném právními předpisy uplatní rovněž omezení a vyloučení odpovědnosti sjednaná ve Smlouvě.',
      },
      {
        lead: '',
        text: 'Je-li Správcem Objednatel nebo některá ze Zapojených obcí, jimž jsou Služby poskytovány na základě téže Smlouvy o poskytování služeb, uplatní se na nároky všech těchto Správců jediný společný souhrnný limit náhrady újmy odpovídající sjednané roční ceně Licence bez DPH podle odst. 11.3 uvedené Smlouvy. Náhrada újmy poskytnutá kterémukoliv z těchto Správců se započítává do společného limitu. Ve vztahu k jiné Zapojené obci než Objednateli se tento limit uplatní na základě jejího přijetí těchto Zpracovatelských podmínek.',
      },
      {
        lead: '',
        text: 'Je-li Správcem samostatný Pořadatel nebo osoba, jejímž jménem Pořadatel jedná, a jsou-li mu Služby poskytovány bezplatně, nepřesáhne souhrnná výše náhrady újmy, kterou je Zpracovatel povinen tomuto Správci poskytnout v souvislosti se Zpracovatelskými podmínkami, částku 10 000 Kč.',
      },
      {
        lead: '',
        text: 'Uvedená omezení se uplatní pouze v rozsahu dovoleném právními předpisy. Nejsou jimi dotčena práva subjektů údajů podle GDPR, pravomoci dozorových úřadů ani odpovědnost v případech, ve kterých ji právní předpisy neumožňují omezit nebo vyloučit.',
      },
    ],
  },
  {
    number: 8,
    title: 'ZÁVĚREČNÁ UJEDNÁNÍ',
    clauses: [
      {
        lead: 'Vztah ke Smlouvě.',
        text: 'Zpracovatelské podmínky představují úplnou dohodu Stran o zpracování osobních údajů Zpracovatelem jménem Správce a nahrazují předchozí ujednání o tomto předmětu. V otázkách tohoto zpracování mají přednost před odchylnými ustanoveními Smlouvy. Ujednání o odpovědnosti podle odst. 7.4 těchto Zpracovatelských podmínek ani povinnosti mlčenlivosti vyplývající ze Smlouvy a právních předpisů tím nejsou dotčeny.',
      },
      {
        lead: 'Salvátorská klauzule.',
        text: 'Neplatnost, neúčinnost, zdánlivost nebo nevymahatelnost některého ustanovení Zpracovatelských podmínek nemá vliv na ostatní ustanovení, pokud mohou samostatně obstát. Strany vadné ustanovení nahradí ustanovením platným a vymahatelným, které se co nejvíce přiblíží jeho původnímu účelu.',
      },
      {
        lead: 'Vymáhání práv.',
        text: 'Neuplatnění některého práva neznamená vzdání se tohoto práva do budoucna ani nezakládá zavedenou praxi mezi Stranami.',
      },
      {
        lead: 'Změna Zpracovatelských podmínek.',
        text: 'Zpracovatel je oprávněn Zpracovatelské podmínky v přiměřeném rozsahu měnit zejména z důvodu změn právních předpisů, technologického vývoje, změn poskytovaných Služeb nebo požadavků na zabezpečení osobních údajů.',
        after: [
          'Změnou Zpracovatelských podmínek nesmí dojít k omezení práv Správce vyplývajících z GDPR, snížení požadované úrovně ochrany osobních údajů ani rozšíření rozsahu zpracování bez odpovídajícího doloženého pokynu Správce.',
          'O změně informuje Zpracovatel Správce e-mailem nejméně 30 dnů před její účinností. Správce je oprávněn změnu odmítnout a z tohoto důvodu Smlouvu před nabytím účinnosti změny vypovědět s výpovědní dobou dvou měsíců, případně delší dobou nezbytnou k obstarání obdobného plnění od jiného poskytovatele. Do skončení Smlouvy se použije dosavadní znění Zpracovatelských podmínek, pokud to právní předpisy umožňují. S ukončením Smlouvy z tohoto důvodu nejsou spojeny žádné sankce ani zvláštní poplatky.',
          'Změny dalších zpracovatelů a aktualizace jejich seznamu se řídí odst. 6.3 až 6.5 těchto Zpracovatelských podmínek. Zpracování osobních údajů v souvislosti s novými funkcionalitami se řídí odst. 4.4 těchto Zpracovatelských podmínek. Tím nejsou dotčena zákonná práva Správce ani omezení změn Smlouvy vyplývající z právních předpisů upravujících zadávání veřejných zakázek.',
        ],
      },
      {
        lead: 'Rozhodné právo.',
        text: 'Zpracovatelské podmínky a právní vztahy z nich vyplývající se řídí právním řádem České republiky a přímo použitelnými právními předpisy Evropské unie. Řešení sporů se řídí Smlouvou.',
      },
      {
        lead: 'Účinnost.',
        text: 'Zpracovatelské podmínky nabývají účinnosti současně se Smlouvou o poskytování služeb, nebo jejich elektronickým přijetím Správcem či osobou oprávněnou jednat jeho jménem, podle způsobu vzniku smluvního vztahu mezi Stranami. Zpracovatel eviduje přijetí Zpracovatelských podmínek, včetně jejich příslušného znění. Zpracování osobních údajů jménem Správce nesmí být zahájeno před nabytím jejich účinnosti. Povinnosti týkající se ochrany osobních údajů, mlčenlivosti, odpovědnosti a ukončení zpracování trvají i po skončení Smlouvy v rozsahu odpovídajícím jejich povaze.',
      },
      {
        lead: 'Platné znění.',
        text: 'Toto znění Zpracovatelských podmínek je účinné od 1.1.2027.',
      },
    ],
  },
]
