# TraceIQ - Software Failure Root Cause Analyzer

## Folder structure
    TraceIQ/
    ├── run.bat / run.sh        start everything from here
    ├── frontend/               the website
    │   ├── index.html          page layout (landing page + 10 workspace sections)
    │   ├── css/styles.css      custom styles (most styling is Tailwind classes in index.html)
    │   └── js/
    │       ├── tailwind-config.js   Tailwind settings (dark mode, fonts)
    │       └── app.js               all page logic: rules engine, results, follow-up Q&A, history, reports
    └── backend/                the Java server (JDK only, no libraries)
        ├── src/traceiq/        Main.java (server + API), Analyzer.java, Store.java, Json.java
        ├── data/training.csv   ML training examples
        └── run.bat / run.sh    compile and start the server

## Run (JDK 17 or newer)
From the project root (the folder containing `frontend` and `backend`):

    Windows:    .\run.bat
    Mac/Linux:  ./run.sh

Then open http://localhost:8080 and click Get Started. There is no login: anyone who can reach the server can use it.
Another port: `.\run.bat 9000`. If you see "Address already in use", an old run is still open: press Ctrl+C in it, or use another port.
Other devices on your network: `http://<your-ip>:8080` (allow the port in your firewall).

No Java? Open `frontend/index.html` directly in a browser. Analysis, history and PDF reports all run in the browser.

## How it works
- The analysis (rules engine, follow-up Q&A, PDF/TXT reports) runs in the browser, in `frontend/js/app.js`.
- History is saved in each visitor's own browser (localStorage), so visitors never see each other's analyses.
- The backend serves the frontend and answers `GET /api/health`. It also keeps an older unauthenticated API
  (`/api/analyze`, `/api/history`, `/api/train`, `/api/sample`, `/api/rules`, `/api/model`) that the page does not use.
  If you host publicly, block `/api/train` at your proxy or remove it from `Main.java`.
- Needs internet on first load for Tailwind CSS, jsPDF and Google Fonts (CDN links in `index.html`).
