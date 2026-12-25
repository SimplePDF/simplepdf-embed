<br/>
<br/>
<div align="center">
  <a href="https://simplepdf.com" target="_blank">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.simplepdf.com/simple-pdf/assets/simplepdf-github-white.png?">
    <img src="https://cdn.simplepdf.com/simple-pdf/assets/simplepdf-github.png?" width="280" alt="Logo"/>
  </picture>
  </a>
</div>
<br/>
<div align="center">
Add a powerful PDF editor directly into your Bubble app.
</div>
<br/>
<br/>
<p align="center">
<br/>
<a href="https://bubble.io/plugin/pdf-editor-and-filler-1673591701449x899138091362287600" rel="dofollow"><strong>Read more about SimplePDF for Bubble.io »</strong></a>
<br/>
<br/>
<a href="https://discord.gg/n6M8jb5GEP">Join Our Discord</a>
  ·
<a href="https://twitter.com/simple_pdf">Follow us on Twitter</a>
</p>
<br/>
<br/>

The plugin's code lives in [`plugin/`](./plugin), one file per section of the plugin editor, ready to paste:

- `simplepdf-embed/header.html` is the SimplePDF Embed element's header, and `simplepdf-embed/<function>.js` its function of that name (`initialize`, `update`, `preview`, `reset`).
- `plugin.json` holds the rest of what Bubble serves (fields, keys, element settings), set by hand. Bubble assigns a new field its id, so a pull request adding one takes `plugin.json` from what the check prints once that version is published and the demo app runs it.
- [`CHANGELOG.md`](./CHANGELOG.md) names the live version, newest first.
- Not in the repository, because Bubble does not serve them: the options of the Display mode and SimplePDF Language dropdowns, and the General tab (categories and icons; the marketplace description and instructions are kept below by hand, not checked).

Bubble keeps its own copy in the [plugin editor](https://bubble.io/plugin_editor?id=1673591701449x899138091362287600), and its GitHub sync can only create a repository of its own, so `main` holds what is live and a change ships this way:

1. A pull request changes the files in `plugin/` and adds the version it will publish at the top of `CHANGELOG.md`, with its description. It is reviewed before anything is pasted.
2. The changed files are pasted into the plugin editor, and the version is published from its Version tab with that description, picking the change type that gives the number `CHANGELOG.md` names.
3. The [demo app](https://simplepdf.bubbleapps.io/version-test) is upgraded to the new version, and the change is tried there.
4. The pull request's Bubble plugin check is run again (after updating the branch from `main` if another plugin change merged meanwhile). It passes once the demo app runs the version `CHANGELOG.md` names and that version's code is `plugin/`; the pull request then merges. Any change after publishing needs a new version. The same check runs locally with `node scripts/check-bubble-plugin.mjs` (after `npm ci` at the repository root), and every morning on `main`, which goes red when the demo app runs a version `main` does not hold: between a publish and its merge, or after a version published without a pull request.

# Description

Add a PDF editor into your Bubble app: add text, checkboxes, signatures, pictures and more!

Get your own SimplePDF account to start collecting your customer PDF submissions straight from your Bubble app.

Available in English, German, Portuguese, Spanish, French and Italian

=========== SHOW ME! ===========

https://simplepdf.bubbleapps.io/version-test

=========== WHAT CAN I DO WITH THIS PLUGIN? ===========

A fully-fledged PDF editor right inside your Bubble app:

- Add text, checkboxes, pictures, signatures
- Add, remove and rotate pages
- Merge PDFs

Display the PDF:

- In a popup
- Inline

Choose the language of the interface between 6 languages:

- English
- German
- Portuguese
- Spanish
- French
- Italian

=== WHY IS IT FREE? ===

https://simplepdf.com/help/faq/is-pdf-editor-free-to-use

# Instructions

Simply place the SimplePDF element wherever needed in your bubble app: any click on the element will open the SimplePDF editor.

If you have any questions, feel free to contact us at bubble@simplepdf.com

Or leave a message in the Bubble forum: https://forum.bubble.io/t/pdf-editor-plugin-fill-forms-add-text-signatures-pictures/271656
