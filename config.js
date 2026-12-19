/* Church Portal settings — the only file you need to edit.
   See SETUP-GUIDE.md for how to get each value. */
window.CHURCH_CONFIG = {
  churchName: 'Shepherd of Christ',
  // Full name, shown in the browser tab and page footer
  fullName: "Shepherds of Christ's Great Commission Global Outreaches",

  // From Google Cloud Console (APIs & Services > Credentials)
  apiKey:   'AIzaSyBAeBVjy8wXG-ANTo8BwPwUvIv5EEroOtM',
  clientId: '604574438480-os5qk6hlffv3cpd7qhdhcbui484vdn8e.apps.googleusercontent.com',

  // From your Google Sheet link: the long code between /d/ and /edit
  spreadsheetId: '18L2BqY-h5b4pKNXgrdaVrkTg_rhnnsXVMwe_j7GGg9g',

  // Leader helper link (after you deploy leader-helper/Code.gs as a Web app). Ends with /exec
  leaderHelperUrl: 'https://script.google.com/macros/s/AKfycbyn-B_psXD3AQj8OgaVURf0tE1EwdfWQbh0aqszFSdjsZOxDZoceeKB6P42xb4UBUBogg/exec',

  // Optional: only these Gmails can sign in (leave [] to allow anyone the Sheet is shared with)
  superAdmins: [],

  // Your tab names in the Google Sheet (change only if you rename a tab)
  tabs: {
    visitors:  'VISITORS INFORMATION',
    leaders:   'LEADER INFORMATION',
    accounts:  'ACCOUNTS',
    disciples: 'LEADER DISCIPLES',
    services:  'SERVICES ATTENDANCE',
    smallgroup: 'SMALL GROUP ATTENDANCE'
  }
};
