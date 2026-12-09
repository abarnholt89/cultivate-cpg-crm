/**
 * Cultivate brand onboarding: builds a brand folder from the template.
 *
 * This script lives inside the "OB Brand Requests" Google Sheet. It adds a
 * "Brand Folders" menu. Click Brand Folders > Create brand folder, type the
 * brand name, and the folder is built. A new row is then added to the sheet
 * with links to the folder and its main files.
 *
 * The Hub can also call it: when a brand is created on Add Brand, the Hub
 * sends the brand name here (doPost) and saves the folder link it gets back.
 * Setup: Project Settings > Script Properties > add HUB_SECRET (the same value
 * as GDRIVE_FOLDER_SCRIPT_SECRET in Vercel), then Deploy > New deployment >
 * Web app, Execute as: Me, Who has access: Anyone. Put the web app URL in
 * Vercel as GDRIVE_FOLDER_SCRIPT_URL.
 *
 * (A copy is kept in the Hub repo at apps-script/ob-brand-folders/Code.gs.)
 */

// "New Brand Folder Example"
const TEMPLATE_FOLDER_ID = '1Vmhzo-pCwKP0qag1JFkLSUQ97XTR1vw6';
// "Cultivate - Brand Folders"
const DESTINATION_FOLDER_ID = '1wJwkAv6vPvPFt7iRCumaAFjwfC516c6A';
// This sheet (OB Brand Requests): used when the Hub calls in, since there's no "active" sheet then.
const LOG_SPREADSHEET_ID = '1BTXI47xtjlfUbwbSxe9FLC6klzHbovENhdsYeQK236Y';

// Template file names used for the log columns.
const CHECKLIST_NAME = '_Cultivate CPG - Onboarding Checklist';
const BRAND_SLIDE_NAME = '_Brand Slide';
const SAMPLE_TRACKING_NAME = '_Sample Tracking';

/** Adds the menu when the sheet opens. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Brand Folders')
    .addItem('Create brand folder', 'createBrandFolder')
    .addToUi();
}

/** Menu: Brand Folders > Create brand folder. */
function createBrandFolder() {
  const ui = SpreadsheetApp.getUi();

  const response = ui.prompt(
    'Create brand folder',
    'Type the brand name:',
    ui.ButtonSet.OK_CANCEL
  );
  if (response.getSelectedButton() !== ui.Button.OK) return;

  const brand = response.getResponseText().trim();
  if (!brand) {
    ui.alert('No brand name entered. Nothing was created.');
    return;
  }

  const result = buildBrandFolder(brand);
  if (result.existed) {
    ui.alert('A folder named "' + brand + '" already exists. Nothing was created.\n\n' + result.folder.getUrl());
    return;
  }
  ui.alert('Done! ' + brand + ' folder is ready:\n\n' + result.folder.getUrl() + result.dateNote);
}

/**
 * Hub: POST {"secret": "...", "brand": "Brand Name"}
 * Replies {"ok": true, "folderUrl": "...", "existed": false, "note": ""} or {"ok": false, "error": "..."}.
 * If the folder already exists it isn't rebuilt; its link is sent back with existed: true.
 */
function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const secret = PropertiesService.getScriptProperties().getProperty('HUB_SECRET');
    if (!secret || body.secret !== secret) return reply({ ok: false, error: 'Not allowed.' });

    const brand = String(body.brand || '').trim();
    if (!brand) return reply({ ok: false, error: 'No brand name was sent.' });

    // One at a time, so two clicks can't build the same folder twice.
    const lock = LockService.getScriptLock();
    lock.waitLock(60000);
    try {
      const result = buildBrandFolder(brand);
      return reply({
        ok: true,
        folderUrl: result.folder.getUrl(),
        existed: result.existed,
        note: result.dateNote.trim()
      });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return reply({ ok: false, error: err.message });
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Builds the brand folder from the template (or finds the existing one).
 * Returns { folder, existed, dateNote }.
 */
function buildBrandFolder(brand) {
  const destination = DriveApp.getFolderById(DESTINATION_FOLDER_ID);

  // Don't rebuild if a folder with this brand name already exists.
  const existing = destination.getFoldersByName(brand);
  if (existing.hasNext()) return { folder: existing.next(), existed: true, dateNote: '' };

  const template = DriveApp.getFolderById(TEMPLATE_FOLDER_ID);
  const brandFolder = destination.createFolder(brand);

  // Keeps track of the copies, keyed by the template file name.
  const copies = {};
  copyContents(template, brandFolder, brand, copies);

  // Update the Sample Tracking dates after everything is copied.
  let dateNote = '';
  const tracker = copies[SAMPLE_TRACKING_NAME];
  if (!tracker) {
    dateNote = '\n\nNote: no Sample Tracking file was found, so no dates were changed.';
  } else {
    try {
      Utilities.sleep(2000); // give Google a moment to finish the copy
      setRequestedDatesToToday(tracker.getId());
    } catch (e) {
      dateNote = '\n\nNote: the Sample Tracking dates could not be updated: ' + e.message;
    }
  }

  // Add a row to the log sheet.
  logBrand(brand, brandFolder, copies);

  return { folder: brandFolder, existed: false, dateNote: dateNote };
}

/**
 * Adds a row: Brand Name | GDrive Link | OB Checklist | Brand Slide | Sample Tracker
 * Uses the tab whose A1 says "Brand Name" (falls back to the first tab).
 */
function logBrand(brand, brandFolder, copies) {
  const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(LOG_SPREADSHEET_ID);
  const sheet = ss.getSheets().find(function (s) {
    return String(s.getRange('A1').getValue()).trim() === 'Brand Name';
  }) || ss.getSheets()[0];

  const link = function (file) { return file ? file.getUrl() : 'Not found'; };

  sheet.appendRow([
    brand,
    brandFolder.getUrl(),
    link(copies[CHECKLIST_NAME]),
    link(copies[BRAND_SLIDE_NAME]),
    link(copies[SAMPLE_TRACKING_NAME])
  ]);
}

/**
 * In a copied Sample Tracking sheet, changes every filled-in
 * "Requested Date" (column E, from row 4 down) to today's date.
 */
function setRequestedDatesToToday(spreadsheetId) {
  const ss = SpreadsheetApp.openById(spreadsheetId);
  const sheet = ss.getSheetByName('Sample Tracker');
  if (!sheet) throw new Error('No tab named "Sample Tracker" in ' + ss.getName());

  const firstRow = 4;
  const lastRow = sheet.getLastRow();
  if (lastRow < firstRow) return;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const range = sheet.getRange(firstRow, 5, lastRow - firstRow + 1, 1); // column E
  const values = range.getValues().map(function (row) {
    return [row[0] === '' ? '' : today];
  });
  range.setValues(values);
  SpreadsheetApp.flush();
}

/**
 * Copies every file and subfolder from source into target.
 * Files whose name starts with "_" get the brand name added in front,
 * e.g. "_Elevator Pitch" becomes "Salata_Elevator Pitch".
 * All other files (like the sample PDFs and images) keep their names.
 */
function copyContents(source, target, brand, copies) {
  const files = source.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    const name = file.getName();
    const newName = name.startsWith('_') ? brand + name : name;
    copies[name] = file.makeCopy(newName, target);
  }

  const folders = source.getFolders();
  while (folders.hasNext()) {
    const sub = folders.next();
    const newSub = target.createFolder(sub.getName());
    copyContents(sub, newSub, brand, copies);
  }
}
