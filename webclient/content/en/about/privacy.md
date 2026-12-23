---

title: Privacy policy
description: NavigaTUM's privacy policy. What data we collect, how it is processed, and the rights of users under the EU General Data Protection Regulation (GDPR).
---

# Privacy policy

This privacy policy describes which personal data NavigaTUM ([nav.tum.de](https://nav.tum.de)) processes, for which purpose, on which legal basis, and for how long.

## Controller

The controller within the meaning of the data protection laws, in particular the EU General Data Protection Regulation (GDPR), is:

::contact-card
Frank Elsinga representing [OpenSource @ TUM e.V.](https://tum.dev)\
Boltzmannstr. 3, 85748 Garching b. München, Germany\
Phone: 089/289-17052\
Email: navigatum (at-symbol) tum.de
::

## Data protection officer

::contact-card
The Data Protection Officer of the Technical University of Munich\
Arcisstr. 21, 80333 Munich, Germany\
Phone: 089/289-17052\
Email: beauftragter(at)datenschutz.tum.de
::

If you have questions about data protection, write us an email or contact the person responsible for data protection in our organisation directly.
You can reach this person through the contact options in the [imprint](/en/about/imprint).

## Operating the website

### Hosting

Our web server is operated by the Leibniz Computing Centre of the Bavarian Academy of Sciences and Humanities (LRZ).
The LRZ therefore processes the personal data you transmit when visiting our website on our behalf:

::contact-card
Leibniz Computing Centre (LRZ) of the Bavarian Academy of Sciences and Humanities\
Boltzmannstraße 1, 85748 Garching near Munich, Germany\
Phone: (089) 35831 8000\
Fax: (089) 35831 9700\
Email: lrzpost(at)lrz.de\
[www.lrz.de](https://www.lrz.de)
::

We have no current contracts with external service providers.

### Logging

When you open this or other web pages, your browser transmits data to our web server.
During an ongoing connection, the web server temporarily records the following data in a log file:

- date and time of the request
- duration of the request
- name of the requested file
- page from which the file was requested
- access status (file transferred, file not found, etc.)
- web browser and operating system used
- amount of data transferred

**In particular, no IP addresses or locations are logged.**
Since no information is logged that can be clearly traced back to individuals, no conclusions about individual persons are possible.

The log entries are evaluated automatically and continuously to detect attacks on the web servers and to react to them.
In individual cases, such as reported malfunctions, errors, and security incidents, we analyse them manually.
Log entries are deleted automatically after at most 2 weeks.

### Encryption

To protect your data during transmission, we use state-of-the-art encryption (TLS) over HTTPS.

### Search queries

Search queries are not stored beyond the regular logging and the quality reports described below.
To reduce response times, the server can cache a limited number of search queries and their results in its main memory.
This cache holds at most 200 queries and is cleared whenever the server restarts.
Your browser may cache search results for up to 2 days.

### Anonymous statistics

To detect problems and improve the service, we collect anonymous statistics while the services are used.
These do not allow any conclusions about the persons using the services.

### JavaScript

This website uses JavaScript.
You can switch JavaScript off in your browser settings.
NavigaTUM then works only partially.

## Cookies and local storage

We only use technically necessary cookies and your browser's local storage (`localStorage`) to keep settings across page changes.
Some functions of the website cannot be offered without them.
The stored values are neither logged nor stored on the server side.
Tracking via cookies is therefore not possible.

| Name                                          | Type         | Purpose                                            | Storage period                                               |
| --------------------------------------------- | ------------ | -------------------------------------------------- | ------------------------------------------------------------ |
| `lang`                                        | cookie       | selected language                                  | 1 year                                                       |
| `user-routing-preferences`                    | cookie       | navigation settings                                | until you close the browser                                  |
| `shownToasts`, `dismissedNotices`             | cookie       | notices you already closed                         | until you close the browser                                  |
| `theme`                                       | localStorage | light or dark theme                                | until you delete it                                          |
| `feedback-token`                              | localStorage | protecting the feedback form against spam          | until you delete it (the token itself is valid for 12 hours) |
| `mensa-price-role`, `mensa-allergen-warnings` | localStorage | price group and allergen hints in the canteen menu | until you delete it                                          |
| `map:activeFilters`, `map:panelCollapsed`     | localStorage | map filters and sidebar                            | until you delete it                                          |
| `lastOutdatedBrowserWarningTime`              | localStorage | time of the last outdated-browser notice           | until you delete it                                          |

You can delete individual or all cookies and stored site data in your browser at any time, or block them in advance.
The browser vendors provide instructions:

- [Mozilla Firefox](https://support.mozilla.org/de/kb/cookies-loeschen-daten-von-websites-entfernen)
- [Google Chrome](https://support.google.com/accounts/answer/61416?hl=de)
- [Opera](http://www.opera.com/de/help)
- [Safari](https://support.apple.com/kb/PH17191?locale=de_DE&viewlocale=de_DE)

## Processing by individual features

### Feedback form

You can report errors and suggestions with the feedback form.
The form transmits the subject, the text, and the selected category.
The feedback can only be traced back to you if you write personal data into the text yourself.

- **Legal basis:** consent under Art. 6(1)(a) GDPR.
  To use the form, you must agree to the [GitHub Terms of Service and Privacy Statement](https://docs.github.com/en/github/site-policy).
- **Recipients:** As part of our commitment to transparency, we store the feedback as a publicly accessible issue on [GitHub](https://github.com/TUM-Dev/navigatum/issues).
  It is therefore not technically limited to a group of people.
  Your data may be transferred outside the European Union.
  You receive a link to the issue to follow its progress.
- **Storage period:** The issue is not deleted automatically.
  You can have it deleted at any time: write an email to navigatum (at-symbol) tum.de with the link to your issue, or contact the data protection officer listed above.
- **Provision:** voluntary.
  For non-public communication, use the contact options in the [imprint](/en/about/imprint).

### Quality reports

To find and fix problems, your browser sends short reports to our server at [nav.tum.de/api/faro](https://nav.tum.de/api/faro).
We use the open-source tool [Grafana Faro](https://grafana.com/oss/faro/) for this.
The reports go only to our own server, not to Grafana.
There are four kinds of reports:

- **Searches:** the search text, the number of results, and whether you opened a result and which one (position and ID).
  Before sending, your browser replaces email addresses, TUM IDs, phone numbers with an area code, other numbers with seven or more digits, and coordinates in the search text with placeholders such as "\[email\]", and cuts web addresses off before the question mark or the hash sign.
  A search text of more than 8 words or 80 characters is replaced entirely with "\[long text\]".
  Your browser sends this report once you pick a result or close the search.
- **Errors:** the error message and the place in the website's program code where the error occurred, if the website malfunctions in your browser.
  If a map fails to load, the report also says which kind of map it was (for example the map on a detail page).
  Web addresses in error messages are cut off before the question mark or the hash sign, so they contain no search text and no coordinates.
- **Loading times:** how quickly a page loads, how stable its layout is, and how quickly it responds to input.
  Only the measured times are sent, not which elements or images were involved.
- **Unsuccessful clicks:** several quick clicks on the same spot, or a click that triggers nothing or an error.
  Only the kind of element (for example a button or the map), the name of the page area or button (for example the search bar or the calendar button), the number of clicks, and the position of the click in the browser window are recorded, not the text of the element.

Each report also contains the kind of page (for example a room's detail page), the language of the page, the version of the website, the name and version of your web browser and operating system, whether you use a mobile device, and a random number that your browser creates when it loads NavigaTUM.
This random number links the reports sent from one browser tab until you reload or close it, for example a search that you rephrase before you open a result.
It exists only in your browser's working memory and is never stored.

- **Not recorded:** your IP address, the full address of the page you are on, your location, and anything that would recognise you on a later visit.
  The reports set no cookies and store nothing in your browser.
- **Personal reference:** The reports contain no name, no account, and no IP address, and we do not try to find out who sent them.
  Several searches from one tab can still point to a person, for example if you search for a name or an address.
  Please do not enter personal data into the search.
  Because the random number is never stored, we cannot find your reports afterwards.
- **Legal basis:** Art. 6(1)(f) GDPR (legitimate interest in detecting errors and improving the search and the website).
- **Recipients:** none.
  The reports are processed only on our servers at the LRZ.
- **Storage period:** Reports are deleted automatically after at most 2 weeks.
- **Provision:** voluntary.
  The website works unchanged if your browser blocks requests to [nav.tum.de/api/faro](https://nav.tum.de/api/faro).

### Navigation from your current location

When navigating, you can use your current location as the starting point in addition to addresses and rooms.
Your browser transmits the location to our server, and the server returns the calculated route.

- **Legal basis:** consent under Art. 6(1)(a) GDPR.
- **Recipients:** Our server has access to the requested route while calculating it.
- **Storage period:** The server discards the location after calculating the route and does not store it.
- **Provision:** voluntary.

### Your location on the map

You can have your own location shown on the map.

- **Legal basis:** consent under Art. 6(1)(a) GDPR.
- **Recipients:** none.
  The location is processed only locally in your browser and is not transmitted to any server.
- **Storage period:** The location is not stored.
- **Provision:** voluntary.

### Third parties contacted directly by your browser

Some features show live data by having your browser contact a third party **directly**.
For all of these services:

- NavigaTUM does not proxy the requests, does not see the responses, and stores no data from them.
- With every request, the third party receives the technically necessary information that every browser sends: your IP address, your browser and operating system (HTTP header `User-Agent`), and the page the request comes from (HTTP header `Referer`).
  Instead of the full address, the third party only learns that the request comes from [nav.tum.de](https://nav.tum.de).
- **No** NavigaTUM identifier and **no** search query entered elsewhere is sent along.
- NavigaTUM has no contract with any of these providers.

#### Nearby public transport (Transitous)

The detail pages for buildings and rooms include a "Nearby public transport" section.
It lists upcoming departures at stops near the location.

::contact-card
Transitous, community-run free and open public transport routing\
[transitous.org](https://transitous.org)\
Source and contact: [github.com/public-transport/transitous](https://github.com/public-transport/transitous)
::

- **When:** Your browser contacts [api.transitous.org](https://api.transitous.org) only once you expand a specific stop.
- **Transmitted:** in addition to the information listed above, the stop ID (for example a DELFI or GTFS stop ID) and the language of the page (German or English).
- **Legal basis:** Art. 6(1)(f) GDPR (legitimate interest in offering departure and arrival information for the displayed location).
- **Storage period:** NavigaTUM stores no data from this feature.
  According to the [Transitous privacy policy](https://transitous.org/privacy/), Transitous logs the IP address, the time, the requested URL (with stop ID and language), and the `User-Agent` for debugging and abuse prevention for at most **2 days**.
  You can request earlier deletion of entries that can be attributed to you (for example by IP address and timeframe) by email directly from the Transitous server maintainers.
  The address is published in the [Transitous privacy policy](https://transitous.org/privacy/).
- **Provision:** voluntary.
  As long as you don't expand a stop, no data is sent to Transitous.

#### Event photos on the map (TUM Campus Apps)

Maps show events as markers with a photo.
Student clubs publish these events in the TUM Campus Apps, whose backend also hosts the photos.

::contact-card
api.tum.app, the backend of the TUM Campus Apps\
Source and contact: [github.com/TUM-Dev/Campus-Backend](https://github.com/TUM-Dev/Campus-Backend)
::

- **When:** Your browser loads an event's photo from [api.tum.app](https://api.tum.app) as soon as its marker is in view on a zoomed-in map, and the full photo once you open the event.
  This happens on the "Map" page with the events layer turned on, and on detail pages whose map shows an event that is happening now or soon.
- **Transmitted:** only the information listed above.
  Each photo has its own address, so api.tum.app can tell which events' photos were loaded.
- **Legal basis:** Art. 6(1)(f) GDPR (legitimate interest in showing what is happening on campus).
- **Storage period:** NavigaTUM stores no data from this feature.
- **Provision:** voluntary.
  If no event is in view on a zoomed-in map, no data is sent to api.tum.app.

#### Learning room availability (IRIS)

Detail pages of buildings and areas with learning room coverage include a "Learning rooms" section.
It shows the current occupancy of the building's learning rooms.

::contact-card
IRIS, learning room display of the Studentische Vertretung (student representation) of TU Munich\
Responsible body: Technical University of Munich, Arcisstraße 21, 80333 Munich, Germany\
[iris.asta.tum.de](https://iris.asta.tum.de)
::

- **When:** Unlike nearby public transport, no explicit action is needed.
  Your browser contacts [iris.asta.tum.de](https://iris.asta.tum.de) automatically once the "Learning rooms" section is visible, and again roughly every 60 seconds.
  If the section scrolls out of view or the tab moves to the background, the refresh pauses.
- **Transmitted:** only the information listed above.
  The request always fetches the full room list, which is identical for every user, and contains **no** indication of which building you are viewing.
- **Legal basis:** Art. 6(1)(f) GDPR (legitimate interest in showing the current learning room availability for the displayed building).
- **Storage period:** NavigaTUM stores no data from this feature.
  According to the [IRIS privacy policy](https://www.devapp.it.tum.de/iris/app/about), the web server logs the IP address, the time, and the requested URL, among others.
  Log entries older than seven days are anonymised by truncating the IP address.
  IRIS is operated by the LRZ.
- **Provision:** voluntary.
  If you don't open a page with learning room coverage, or the section is not visible, no data is sent to IRIS.

## Other recipients

If necessary, your data is transmitted to the competent supervisory and auditing authorities for the exercise of their respective control rights.

To prevent threats to information technology security, data may be forwarded to the Bavarian State Office for Information Security (Landesamt für Sicherheit in der Informationstechnik) in the event of electronic transmission and processed there on the basis of Art. 12 et seq. of the Bavarian E-Government Act.

## Your rights

If we process your personal data, you have the following rights as a data subject:

- **Access** to the data stored about you (Art. 15 GDPR).
- **Rectification** if incorrect personal data is processed (Art. 16 GDPR).
- **Erasure or restriction of processing** if the legal requirements are met (Art. 17 and 18 GDPR).
- **Data portability** if you have consented to the processing or there is a contract for data processing, and the processing is carried out by automated means (Art. 20 GDPR).
- **Withdrawal of consent** at any time with effect for the future, if the processing is based on your consent.
  This does not affect the lawfulness of the processing carried out before the withdrawal.
- **Objection** at any time on grounds relating to your particular situation, if the processing is based exclusively on Art. 6(1)(e) or (f) GDPR (Art. 21(1) sentence 1 GDPR).

For more information on the processing of your data and your rights, contact us using the details of the [controller](#controller) above.

### Right to lodge a complaint with the supervisory authority

You also have the right to lodge a complaint with the Bavarian State Commissioner for Data Protection:

::contact-card
Postal address: P.O. Box 22 12 19, 80502 Munich, Germany\
Address: Wagmüllerstraße 18, 80538 Munich, Germany\
Phone: 089 212672-0\
Fax: 089 212672-50\
Email: poststelle(at)datenschutz-bayern.de\
[www.datenschutz-bayern.de](https://www.datenschutz-bayern.de/)
::

## Changes to this privacy policy

We reserve the right to adapt this privacy policy so that it always complies with current legal requirements, or to reflect changes to our services, for example when introducing new services.
The new privacy policy then applies to your next visit.
