---

title: About NavigaTUM
description: NavigaTUM is an open-source tool developed by students for students to help you find your way around the Technical University of Munich (TUM).
---

# About NavigaTUM

NavigaTUM helps you find rooms, buildings, and locations of [TUM](https://tum.de) in Munich, Garching, Weihenstephan, Heilbronn, and Straubing.
You don't need a login, and we show no ads and don't track you.

NavigaTUM is not an official TUM service.
We are volunteers at [OpenSource @ TUM e.V.](https://tum.dev) and develop the project as [open source](https://github.com/TUM-Dev/NavigaTUM), by students for students.

::about-illustration{name="mi-building" alt="Illustration of the entrance of the mathematics and informatics building in Garching, with the TUM, Bavarian, and German flags and students walking past"}
::

## Where the data comes from

NavigaTUM combines several sources and curates them.

- **[TUMonline](https://campus.tum.de)** provides the foundation: buildings, rooms, organisations, and calendar entries.
  We import this data regularly and automatically, partially restructure it (for example for building complexes), and fix errors.
- **[OpenStreetMap](https://www.openstreetmap.org)** is the foundation of the map: building outlines, indoor data, points of interest, and many opening hours.
  When we fix something on the ground, we also fix it in OpenStreetMap, so every other map benefits as well.
  Map data © OpenStreetMap contributors.
- **The former TUM Roomfinder** has been replaced by NavigaTUM.
  We keep its site plans and room metadata as an archived dataset.
- **Curated by hand** are coordinates, names, the search ranking, opening hours (with a source for each entry), and some hand-drawn site plans.
  Hints from the community help us with that.

Some content loads live:

- Public transport stops and departures from the community-run project [Transitous](https://transitous.org).
- The current learning room availability from [IRIS](https://iris.asta.tum.de), the student council's learning room display.
- Menus and canteen opening hours from the [eat-api](https://github.com/TUM-Dev/eat-api), which prepares the data of the Studierendenwerk.
- Information about the branch libraries from the [TUM University Library](https://www.ub.tum.de/en/branch-libraries).

## Images

The photos of buildings and rooms come from the community.
For every image, we record who took it and under which license it is published (for example CC0 or CC BY).
You can view both directly on the image.

You can contribute your own photos with the edit button on every detail page.

## How to contribute

NavigaTUM depends on people reporting errors and filling gaps.
Direct corrections help us the most:

- **Wrong coordinates or names**: edit them on the detail page itself.
- **Missing entries**: [propose them](/en/propose).
  Your proposal automatically becomes a pull request, which we can often merge as-is.
- **Missing map details**: add them to [OpenStreetMap](https://www.openstreetmap.org).
  They show up here automatically afterwards.
- **Anything else**: use the feedback form on every page.
  It creates a public issue [on GitHub](https://github.com/TUM-Dev/NavigaTUM/issues) whose progress you can follow.

The code is [open source](https://github.com/TUM-Dev/NavigaTUM), and we welcome new contributors.
