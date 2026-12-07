/**
 * Device repair intake and analysis backend: the entry point.
 *
 * Azure Functions loads this file ("main" in package.json). It only loads the
 * files below, and each of those registers its own functions.
 *
 * pages.js
 *     GET  /portal                       customer repair request form
 *     GET  /dashboard                    staff dashboard (asks for the staff key)
 *     GET  /css/...  and  /js/...        their stylesheets and scripts; the
 *                                        full list is WEB_FILES in pages.js
 *
 * submit.js: the customer API
 *     POST /api/submissions              a repair request -> {"id", "status"}
 *
 * staff.js: the staff API (every call needs the X-Staff-Key header)
 *     GET  /api/tickets                  all repair requests, newest first
 *     GET  /api/tickets/{id}             one ticket with its analysis
 *     GET  /api/tickets/{id}/file?name=  download one uploaded file
 *     POST /api/tickets/{id}/reanalyze   run the AI analysis again
 *     POST /api/tickets/{id}/status      mark a ticket (unreviewed, in repair,
 *                                        completed)
 *
 * queue.js: background work
 *     Queue "analysis-jobs"              one message per ticket; `process`
 *                                        picks it up and calls OpenAI
 *
 * Those files share a few helpers that register nothing themselves:
 *     validation.js                      checks a submitted form and its photos
 *     tickets.js                         what a ticket is; creating and updating one
 *     analysis.js                        the OpenAI step
 *     store.js                           Blob Storage
 *     http.js                            JSON responses
 */

require("./pages");
require("./submit");
require("./staff");
require("./queue");
