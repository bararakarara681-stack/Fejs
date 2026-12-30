# Fejs · Proportio Studio

Lokalny panel obsługi zapytań o meble. Next.js 15, Prisma 7, SQLite i pojedynczy worker Node.js. Interfejs i generator szablonowy działają bez kluczy API. Domyślna symulacja nie publikuje na Facebooku.

## Uruchomienie

Na Linuksie z Node.js 24 i npm, w katalogu repozytorium:

```sh
cp -n .env.example .env
npm ci
npm run setup
npm run dev
```

W drugim terminalu uruchom `npm run worker`. Otwórz panel na 127.0.0.1, port 3000. Wersję produkcyjną buduje `npm run build`, uruchamia `npm start`. Wskaźnik workera gaśnie po 30 sekundach bez sygnału. Proces działa co 2 sekundy, panel odświeża się co 4 sekundy.

Alternatywnie po przygotowaniu .env uruchom `docker compose up --build -d`. Sprawdź `docker compose ps` i `docker compose logs worker`. Zatrzymaj przez `docker compose down`. Baza i zdjęcia pozostają w wolumenie store. Uruchomienie bez Dockera używa osobnego katalogu data. Nie łącz obu instancji z tą samą bazą. Używaj dokładnie jednego workera na bazę. Przed aktualizacją zatrzymaj usługi i wykonaj kopię całego katalogu danych.

Panel nie ma logowania. Używaj wyłącznie na zaufanym komputerze lub w tunelu SSH do portu lokalnego. Nie wystawiaj publicznie. API wymaga lokalnego nagłówka Host i tego samego Origin przy zapisach. Dane leadów i zdjęcia są przechowywane lokalnie bez szyfrowania aplikacyjnego.

## Obsługa

1. Dodaj link w formacie `https://facebook.com/groups/123/permalink/456/` lub `https://facebook.com/123/posts/456/`. Opis jest opcjonalny. Sam link daje szablon ogólny, aplikacja nie pobiera treści z Facebooka.
2. Filtry odległości i ceny uwzględniają wyłącznie znane wartości. Minimum porównuje dolną granicę wyceny klienta. Prefiks sprawdzany jest także dla wpisów ręcznych o tytule „Zapytanie o meble”. Ten sam URL zawsze wskazuje pierwotny rekord, również po symulacji lub błędzie. Jeśli embed Discorda zawiera numeryczne pole `ID autora`, powtórne zapytanie tego samego autora w tej samej grupie i oknie czasowym jest pomijane. Podobieństwo opisu w grupie od 85% w oknie domyślnie 24 h pomija powtórki.
3. System planuje komentarz od razu i wiadomość po minucie. W galerii można dodać zdjęcia JPG, PNG i WebP do 8 MB. Najnowsza pasująca realizacja jest podglądem do ręcznego użycia. Zapisany tryb symulacji nigdy nie zmienia się we wpis produkcyjny. Globalna symulacja obejmuje także oczekujące zadania w momencie wykonania. Pauza zatrzymuje kolejne zadania. Nie wycofuje operacji już wysłanych ani nie blokuje przyjmowania leadów i generowania tekstów.
4. Patchright publikuje komentarze w skonfigurowanych grupach. Dla pozostałych grup i nierozpoznanego edytora operator może skopiować komentarz, otworzyć post i oznaczyć zadanie jako wykonane. Firma odpowiada pod własną nazwą. Brak automatycznych rekomendacji z innych kont. Dziennik pokazuje 300 ostatnich zdarzeń, panel 150 ostatnich leadów oraz wszystkie z otwartymi zadaniami.
5. Przy nieznanym wyniku wysyłki sprawdź stan w Meta przed ręczną interwencją. Worker nie ponawia wysyłki automatycznie. Po starcie oznacza przerwane wysyłki jako UNKNOWN_DELIVERY. Limity dzienne obejmują potwierdzone wysyłki przez API i przeglądarkę.

## Integracje opcjonalne

- Uzupełnij .env i zrestartuj oba procesy. Nie zapisuj sekretów w Git. BRAND_FANPAGE_NAME oraz BRAND_REALIZATIONS_URL ustawiają podpis i link.
- Discord wymaga DISCORD_BOT_TOKEN, DISCORD_LEADS_CHANNEL_ID, dostępu do kanału oraz włączenia Message Content Intent. Użyj zaufanego kanału. Bot przyjmuje nowe wiadomości zawierające link i pierwszy embed, także z webhooków. DISCORD_ALERT_WEBHOOK_URL służy do powiadomień o problemie z tokenem Meta, utracie sesji lub konieczności weryfikacji.
- AI_PROVIDER i AI_MODEL inicjalizują ustawienia tylko przy pierwszym uruchomieniu. Zmiany zapisuj w Regułach i AI. Dla openai lub gemini ustaw AI_API_KEY właściwego dostawcy. Domyślne modele to gpt-4o-mini i gemini-2.5-flash. Tekst leada trafi do dostawcy również w symulacji. Stosuj local do testów offline. Walidacja wypowiedzi jest heurystyczna, przed włączeniem wysyłki sprawdź wyniki i uprawnienia.
- Meta wymaga uprawnionego tokenu strony np. META_TOKEN_STUDIO w .env. W panelu podaj nazwę zmiennej i numeryczne ID strony. Zweryfikuj META_GRAPH_VERSION i uprawnienia do komentarzy i Messengera. Automatyczny komentarz dotyczy tylko zgodnego ID strony. Odpowiedź w Messengerze wymaga podania w formularzu właściwej strony, PSID i czasu rzeczywistej wiadomości przychodzącej z ostatnich 24 h. Operator potwierdza te dane. System nie odczytuje skrzynki ani nie inicjuje kontaktu z autorami postów. Bez tych danych zadanie otrzymuje DM_BLOCKED. Brak lub wygaśnięcie tokenu zatrzymuje konto. Po wymianie tokenu i restarcie wznów konto w panelu.

## Patchright i komentarze w grupach

Automatyzacja działa dla jednej strony firmowej. Dodawaj wyłącznie grupy, w których masz zgodę na publikację i automatyzację. Każdy nowy link w skonfigurowanym kanale Discord może wywołać publikację. Ogranicz możliwość pisania na kanale do zaufanych źródeł.

1. W panelu **Konta** dodaj numeryczny identyfikator strony i dokładną nazwę wyświetlaną w polu komentarza. Ustaw nazwę zmiennej tokenu, np. `META_TOKEN_STUDIO`. Jej wartość jest wymagana tylko przy korzystaniu z API Meta.
2. W pliku `.env` ustaw `FB_PAGE_ID` równy ID strony i `FB_GROUP_IDS` jako listę identyfikatorów lub nazw z adresów grup oddzielonych przecinkiem, np. `123,meble.warszawa`. Pusta lista wyłącza automatyczną publikację w grupach. Zrestartuj panel i worker po zmianach.
3. Zatrzymaj worker. W środowisku graficznym uruchom `npm run facebook:login`. Zaloguj się bezpośrednio w przeglądarce i przełącz na stronę firmową. Zakończ przyciskiem Enter w terminalu. Używaj tego samego katalogu danych przy logowaniu i pracy workera. Katalog `data/facebook/<ID>` zawiera prywatną sesję. Nie udostępniaj go ani nie dodawaj do Git.
4. Lokalnie wymagany jest Chrome lub Chromium. Zmienna `CHROMIUM` wskazuje plik wykonywalny. Domyślnie worker używa okna przeglądarki. Bez ekranu można użyć `xvfb-run -a npm run worker` lub `FB_HEADLESS=true`. Logowanie zawsze wymaga widocznego okna.
5. Docker uruchamia Chromium pod Xvfb. Przy pierwszym logowaniu zatrzymaj usługę worker i użyj `docker compose run --rm --no-deps worker npm run facebook:login` w środowisku z wcześniej skonfigurowanym dostępem kontenera do zaufanego wyświetlacza graficznego. Sam Xvfb nie zapewnia interaktywnego pulpitu. Lokalna instalacja i Docker mają oddzielne profile. Po logowaniu uruchom `docker compose up -d worker`.
6. Sprawdź symulację, nazwę strony i grupy przed wyłączeniem symulacji. Wysyłka obejmuje nowe leady. Tryb symulacji nie otwiera Facebooka. W trybie wysyłki worker sprawdza adres posta, edytor z nazwą strony, widoczne duplikaty, pauzę i limity. Identyfikacja w przeglądarce opiera się na widocznej nazwie, więc używaj dedykowanego profilu. Brak jednoznacznego edytora prowadzi do obsługi ręcznej. Do potwierdzenia wysyłki worker wymaga widocznego tekstu po przeładowaniu strony. Zmiany układu lub sortowanie komentarzy mogą uniemożliwić potwierdzenie.
7. Przy statusie SESSION_EXPIRED lub CHECKPOINT dokończ weryfikację samodzielnie w tym samym profilu. Wznów konto w panelu. Przy UNKNOWN_DELIVERY sprawdź post przed ponownym kontaktem. Załączanie zdjęć pozostaje ręczne. Zasady wiadomości prywatnych opisano w sekcji integracji.

### Sesja strony i monitoring

W zakładce **Konta** wstrzymaj stronę o ID skonfigurowanym w FB_PAGE_ID, poczekaj na zakończenie trwających zadań i otwórz **Sesja firmowa i proxy**. Możesz korzystać z logowania w przeglądarce albo jednorazowego importu własnych cookies Facebooka. Nie przesyłaj ich do czatu ani repozytorium. Używaj zaufanego komputera i połączenia lokalnego lub tunelu SSH.

- Import przyjmuje tablicę JSON obiektów z polami `name`, `value`, `domain` (facebook.com lub www.facebook.com, opcjonalnie z kropką na początku), `path` ustawionym na / i opcjonalnie `expires` lub `expirationDate` w sekundach. Odrzuca wygasłe wpisy. Import przy następnym otwarciu profilu zastępuje jego cookies Facebooka. Wznów konto po zapisie.
- Plik oczekujący w `data/browser-settings` jest lokalny, bez szyfrowania aplikacyjnego, z uprawnieniami 0600. Aplikacja usuwa go po próbie zastosowania. Możesz też wycofać import przed użyciem. W symulacji plik czeka na otwarcie przeglądarki. Chroń wolumen i kopie zapasowe tak jak samą sesję.
- Opcjonalny firmowy serwer proxy skonfiguruj w .env pod nazwą zaczynającą się od FB_PROXY_, np. `FB_PROXY_OFFICE`. Ustaw adres URL HTTP, HTTPS lub SOCKS5 (SOCKS5 bez uwierzytelnienia), uruchom usługi ponownie i wpisz w panelu wyłącznie nazwę zmiennej. Puste pole wyłącza proxy. Dotyczy wyłącznie profilu przeglądarki.
- NOT_A_MEMBER oznacza pominięcie grupy z widoczną opcją dołączenia. Weryfikacja sesji po wysłaniu zatrzymuje konto również wtedy, gdy wynik wysyłki jest nieznany. Nie ponawiaj publikacji bez sprawdzenia posta.
- Zrzuty prób przeglądarkowych są dostępne w **Logach** i historii leada. Są przechowywane w bazie SQLite, bez automatycznego usuwania. Ekrany logowania i weryfikacji są zasłonięte. Pozostałe obrazy mogą zawierać dane osobowe. Symulacja, wywołania Graph API i awarie uruchamiania przeglądarki nie tworzą zrzutu.

## Weryfikacja

```sh
npm run check
npm test
npm run build
```

Testy Vitest używają baz tymczasowych i atrap usług. Testy Patchright wymagają Chromium w /usr/bin/chromium lub ścieżki CHROMIUM. Przechwytują żądania strony i obsługują je lokalnie. Test interfejsu tworzy rekord, dlatego uruchamiaj go tylko na nowej bazie z domyślną symulacją i lokalnym generatorem. Po buildzie w pierwszym terminalu:

```sh
export DATABASE_URL="file:$(mktemp -d)/smoke.db"
node migrate.mjs
npm start -- -p 3100
```

W drugim terminalu wykonaj `npm run smoke`. W razie potrzeby ustaw CHROMIUM na ścieżkę przeglądarki. Test sprawdza widoki desktopowe i mobilne.

Migracje wykonuje migrate.mjs przez node:sqlite i PRAGMA user_version. Prisma używa adaptera libSQL. Skrypt setup wskazuje /dev/null jako nieużywaną ścieżkę natywnego silnika schematu wyłącznie na czas generowania klienta JS. Nie wymaga pobierania tego silnika. Przy zmianach schematu aktualizuj też wersjonowane migracje SQL i ich obsługę.
