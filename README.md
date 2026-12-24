<div align="center">
  <img src="packages/app/public/mono-default.png" alt="Mono Studio Logo" width="128">
  <h1>Mono Studio v3</h1>
  <p>A next-generation mobile IDE and powerful extension ecosystem.</p>

  [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
  [![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/monostudio-org/mscode/pulls)
  [![Platform: Web | Android](https://img.shields.io/badge/Platform-Web%20%7C%20Android-lightgrey.svg)](#)
</div>

---

## Overview
 
Mono Studio is an advanced code editor designed like vscode alternative. Built with a highly modular architecture, Integrated Git version control, Language Server Protocol (LSP) support, Extension Environements and Dual terminal environment.

## Mono Studio (MS Code)
#### Features & Docs Overview

[🌐 Check Website](https://monostudio-code.vercel.app)

Join [Telegram](https://t.me/monostudio_in) for Latest Release , Support & Updates

--- 

<!-- ![Title Image Description](packages/app/public/title_image.png) -->

<img width="1080" height="588" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/674975fe-edde-44d5-88fc-560b42eeeee4" />


<img width="1080" height="632" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/7862141c-449b-4846-8996-92462f0f2458" />

<br>
<hr> 
<br>

- Dual Terminal (on tablet preview)

<img width="938" height="1247" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/a588cde3-c58e-4ad4-a84b-4c1a2fbc2773" />

<br>
<hr>
<br>

- Dual Terminal (on phone preview)

<img width="1078" height="2357" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/2fb01a81-3644-40b2-a604-d52dfcc8cd05" />


<br>
<hr>
<br>

- LSP & Code Runner 

<img width="1080" height="2400" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/7da87a7f-b85a-4014-a1c2-3e567c8ad319" />

<br>
<hr>
<br>

- Extensions

<center>
  
<img width="1080" height="2353" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/2b56dcd2-127f-4d16-b08b-e98e15669d07" />

<br>
<hr>
<br>

- Split Preview - Explorer , Explorer Visualizer , Edtor Split (with preview) , Terminal

<img width="1079" height="2352" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/03368ccc-e768-40eb-acc3-a1a55ecc2f89" />

<br>
<hr>
<br>

- Search with Explorer Visualizer

<img width="1080" height="2400" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/9d1932c4-6c18-45fa-a314-3a06f6f87d55" />

<br>
<hr>
<br>

- Customizable , Visual Live Widgets and Settings

<img width="1080" height="2252" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/b8b6090b-7629-4df3-a5ad-990f0661fff9" />


<br>
<hr>
<br>

- Search Editor (Top Performance) 

<img width="1079" height="2244" alt="clipboard_img_thumb" src="https://github.com/user-attachments/assets/b963f4e6-0e18-4231-94c1-28dfe99ec4bb" />


</center>

## Key Features

Based on a strictly typed, modular architecture, Mono Studio offers the following core capabilities:

* **Advanced Editor (Mono Editor based):** 
  * Full-featured code editor with syntax highlighting and auto-completion.
  * Mobile-first touch interactions (Teardrops, Touch Scroll, Touch Interceptors).
  * Diff Editor, Breadcrumbs, Minimap, and Sticky Highlights.
  * Auto-save and background backup state management.
* **Integrated Explorer:**
  * File tree with inline input and empty workspace handling.
  * Workspace symbol navigation and generic tree view capabilities.
* **Extension Ecosystem:**
  * Dedicated Extension Host and API runtime.
  * In-app Marketplace for searching, installing, and managing `.msxt` extensions.
  * Support for dynamic contributions and custom runtime configurations.
* **Version Control (Git):**
  * Built-in Git backend with branch management and remote synchronization.
  * Commit history tracking, changed file viewing, and Git status indicators.
* **Language Server Protocol (LSP):**
  * Built-in process managers for multiple language servers.
  * First-class support for C/C++, Python, HTML, CSS, JSON, and JS/TS.
* **Termis (Terminal & Output):**
  * Integrated Terminal (Alpine Based)
  * Output panels, problem matchers, and automated task execution.
* **Customization:**
  * Comprehensive settings UI with schema validation.
  * Configurable keybindings and a dynamic status bar.

## Architecture

The codebase is organized into distinct, decoupled domains to ensure maintainability and scalability. State management is handled globally across the application.

* `/features` - Contains all core IDE functionalities (Editor, Git, Terminal, LSP, etc.).
* `/platforms` - Environment-specific abstractions (Android, Web).
* `/store` - Centralized state management for layout, navigation, themes, and global events.

## Getting Started

### Prerequisites

Ensure you have the following installed on your local development machine:
* Node.js (v18 or higher recommended)
* npm or yarn

### Installation

1. Clone the repository:
```bash
   git clone [https://github.com/monostudio-org/mscode.git](https://github.com/monostudio-org/mscode.git)
   cd mscode

```

2. Install dependencies:

```bash
   npm install

```

3. Environment Configuration:
The application requires Supabase credentials to handle authentication and backend services. Navigate to the app package and set up your environment variables:

```bash
   cd packages/app
   mv .env.example .env

```

Open the newly created `.env` file. You can either use the provided test credentials for local UI testing and open-source contributions, or insert your own from [Supabase](https://supabase.com/):

```env
   # Default test keys for open-source contributors
   VITE_SUPABASE_URL=[https://test-project-id.supabase.co](https://test-project-id.supabase.co)
   VITE_SUPABASE_ANON_KEY=test-anon-key-provided-for-contributors

```

4. Start the development server:

```bash
   npm run dev

```

## Contributing

Mono Studio is an open-source project, and we welcome contributions from the community. Whether you are fixing a bug, adding a new feature, or improving documentation, your help is appreciated.

### Submitting a Bug Report or Feature Request

If you find a bug or have an idea for a new feature, please use our issue tracker:

1. Navigate to the **Issues** tab in this repository.
2. Search existing issues to avoid duplicates.
3. Click **New Issue** and select the appropriate template (Bug Report or Feature Request).
4. Provide as much context as possible, including steps to reproduce, expected behavior, and environment details.

### Pull Request Process

1. Fork the repository and create your feature branch: `git checkout -b feature/my-new-feature`
2. Commit your changes logically and with clear commit messages.
3. Push to your branch: `git push origin feature/my-new-feature`
4. Submit a Pull Request against the `main` branch.
5. Ensure your code follows the existing style guidelines and passes all checks.

## License

This project is open-source and licensed under the [MIT License](LICENSE).

Copyright (c) 2026 Mono Studio.
