# ☀️ SunSide SG

**Find the shadier side of your Singapore bus journey.**

[Try SunSide SG](https://peanuts2.github.io/sunsideSG/)

SunSide SG is a free, browser-based tool that estimates whether you should sit on the **left** or **right** side of a bus to reduce direct sunlight during your journey. Instead of looking only at the sun's current direction, it compares estimated sunlight exposure over the selected portion of a bus route.

## Features

- **Search by bus service** — choose a Singapore bus number.
- **Choose your journey** — select a boarding stop and a downstream alighting stop by stop code or name.
- **Set your departure time** — account for changes in the sun's position during the day.
- **Get a seat recommendation** — LEFT, RIGHT, or EITHER SIDE.
- **Compare exposure** — view the estimated relative sunlight exposure on each side.
- **No GPS tracking or login** — plan your journey before boarding.

## How to use

1. Open [SunSide SG](https://peanuts2.github.io/sunsideSG/).
2. Select your **bus service** and **route direction**.
3. Choose your **boarding** and **alighting** bus stops.
4. Enter your **departure date and time**.
5. Select **Find my shady seat** to see the recommendation.

## How it works

The app reads Singapore bus-service, bus-route, and bus-stop data from a local `bus-data.json` file. It identifies the stop sequence for the selected journey, approximates travel headings between consecutive bus stops, estimates the sun's position over the trip, and compares time-weighted directional sunlight exposure on the two sides of the bus.

The side with the lower estimated exposure is recommended. If the sun is below the horizon or the difference is negligible, either side may be suitable.

### Current limitations

- **Approximate route geometry:** The current prototype uses straight lines between consecutive bus stops, not the exact roads or turns taken by buses.
- **Estimated timing:** Actual traffic, waiting time, and bus speeds can change the exposure calculation.
- **Simplified sunlight model:** Cloud cover, building shadows, trees, window tinting, and seat-specific conditions are not included.
- **Data freshness:** Bus routes and stops can change; the static dataset must be refreshed periodically.
- **Not a guarantee:** Recommendations are estimates, not real-time measurements of heat or sunlight inside the bus.

## Technology

- **HTML, CSS, JavaScript** — website and calculation logic
- **LTA DataMall** — Singapore bus services, stops, and routes
- **Static JSON** — public bus data bundled with the website
- **GitHub Pages** — free website hosting

## Project structure

```text
sunsideSG/
├── index.html           # Website interface and calculation logic
├── bus-data.json        # Public Singapore bus datasets
└── README.md            # Project documentation
```

The bus data can be regenerated locally using a separate downloader script. **Never commit an LTA DataMall API key or other credentials to this repository.**

## Run locally

1. Download or clone this repository.
2. Ensure `index.html` and `bus-data.json` are in the same directory.
3. Start a local HTTP server in that directory:

   ```bash
   python -m http.server 8000
   ```

4. Open `http://localhost:8000/` in your browser.

A local server is recommended because browsers may block loading JSON files when `index.html` is opened directly via `file://`.

## Roadmap

- [x] Publish the website on GitHub Pages
- [x] Add bus service and boarding/alighting stop selection
- [x] Add departure-time-based sunlight recommendations
- [ ] Validate recommendations against real bus journeys
- [ ] Replace stop-to-stop straight lines with accurate road geometry
- [ ] Improve journey-time estimates
- [ ] Add a route map and sunlight-exposure timeline
- [ ] Automate bus-data refreshes
- [ ] Improve the mobile experience

## Data attribution

Bus-service, route, and stop information is sourced from Singapore's **Land Transport Authority (LTA) DataMall**. Refer to [LTA DataMall](https://datamall.lta.gov.sg/) for dataset information and applicable usage terms.

## Feedback and contributions

Found an incorrect recommendation or have an idea for improvement? Open an issue in this repository with the bus service, direction, boarding and alighting stops, departure date/time, and a description of what happened. **Do not include private API keys or personal information.**

---

*SunSide SG is an independent student project and is not an official LTA service.*
