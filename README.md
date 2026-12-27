# 7Khat (7-Line)
### Tehran Public Transit & Routing

**7Khat** is a Tehran-focused public transportation and route-planning project built with **Node.js** and **Python**.

The project aims to make navigating Tehran's interconnected 7-line transit network easier, faster, and more accessible by providing a structured approach to public transit data and route planning.

## 🚇 Why 7Khat?

Navigating a complex public transportation network can be challenging, especially when multiple lines and transfers are involved.

7Khat focuses on:

- **Tehran-Focused Routing:** Designed around Tehran's public transit network, including its lines, stations, and transfer points.
- **Simplified Transfers:** Helping commuters identify clearer and more practical routes between stations.
- **Structured Transit Data:** Using Python-based tools to process, organize, and validate station and line datasets.
- **Flexible Architecture:** Combining Node.js application logic with Python data-processing workflows.

## 🛠️ Tech Stack

| Technology | Purpose |
|---|---|
| Node.js | Application logic, APIs, and routing services |
| Python | Data processing, normalization, and validation |

## 📁 Project Structure

```text
7khat/
├── src/                 # Node.js application source
├── scripts/             # Python data-processing scripts
├── data/                # Transit lines and station datasets
├── package.json         # Node.js dependencies and scripts
├── requirements.txt     # Python dependencies
└── README.md
```

*Note: The directory structure above is illustrative and may vary depending on the actual repository layout.*

## 🚀 Getting Started

### Prerequisites

Make sure you have the following installed:

- [Node.js](https://nodejs.org/) (v18 or later recommended)
- [Python](https://www.python.org/) (3.10 or later recommended)
- Git

### Installation

**1. Clone the repository**

```bash
git clone https://github.com/<your-username>/<your-repo-name>.git
cd <your-repo-name>
```

**2. Install Node.js dependencies**

```bash
npm install
```

**3. Set up the Python environment**

```bash
python -m venv .venv
```

Activate the virtual environment:

```bash
# Windows
.venv\Scripts\activate

# Linux / macOS
source .venv/bin/activate
```

Install Python dependencies:

```bash
pip install -r requirements.txt
```

## ▶️ Usage

### Run Python Scripts

```bash
python scripts/<your-script>.py
```

### Start the Node.js Application

```bash
npm start
```

*Make sure to replace the example commands with the actual scripts available in the repository.*

## 🗺️ Roadmap

- [ ] Refine route-finding algorithms and transfer handling across all 7 lines.
- [ ] Expand automated tests for important commuter routes.
- [ ] Improve station and transit-line data validation.
- [ ] Add detailed usage examples and API documentation.
- [ ] Improve project documentation for contributors.

## 🤝 Contributing

Contributions are welcome!

Whether you want to report a bug, improve routing logic, or correct transit data, your contributions can help make 7Khat better.

To contribute:

1. Open an issue describing the proposed change or problem.
2. Fork the repository.
3. Create a new branch for your changes.
4. Submit a pull request with a clear description.

## 📄 License

This project is open source. Licensing information will be added once a license is selected.
