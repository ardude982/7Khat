7Khat (7-Line) — Tehran Public Transit & Routing

7Khat is a Tehran-focused public transit and routing project built with Node.js and Python. It is designed to make navigating Tehran's interconnected 7-line transit network clearer, faster, and more practical for everyday commuters.

Note: Replace placeholder commands, repository URLs, and directory paths below to match your exact repository layout.

Why 7Khat?

Global mapping apps often miss practical local context when routing across complex urban transit systems. 7Khat focuses on:

Tehran-specific routing: Built around actual city corridors, stations, and multi-line transfers across the 7 lines.

Reduced transfer friction: Highlights clearer, more realistic paths for everyday riders instead of purely theoretical routes.

Structured transit data: Uses Python workflows to normalize, clean, and validate station/line datasets alongside Node.js application and routing logic.

Tech Stack

Node.js — Application/API layer and routing service logic

Python — Data processing, normalization, and validation scripts

Project Structure

A typical layout for the repository:

7khat/
├── src/                # Node.js source code (routing / API)
├── scripts/            # Python scripts (data processing / validation)
├── data/               # Transit line & station datasets
├── package.json        # Node.js dependencies and scripts
├── requirements.txt    # Python dependencies
└── README.md


Getting Started

Prerequisites

Node.js (v18+ recommended)

Python (3.10+ recommended)

Installation

Clone the repository

git clone https://github.com/<your-username>/<your-repo-name>.git
cd <your-repo-name>


Install Node.js dependencies

npm install


Set up Python environment & dependencies

python -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate
pip install -r requirements.txt


Usage

Run Python data / validation scripts

python scripts/<your-script>.py


Run the Node.js application

npm start


Roadmap

[ ] Refine pathfinding and transfer edge cases across all 7 lines

[ ] Expand automated tests for critical commuter routes

[ ] Improve station/line dataset validation and documentation

[ ] Add clearer examples and API/CLI usage docs for contributors

Contributing

Contributions, bug reports, and local transit data corrections are welcome!
Please open an issue or submit a pull request with clear details about the route, station, or transfer you are updating.

License

This project is open source. Specify your license here (e.g., MIT).
