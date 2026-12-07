/**
 * Sends ten made-up repair requests to the portal's API, for testing.
 *
 * Usage:  node scripts/seed-tickets.js [base URL]
 *         The base URL defaults to http://localhost:7071, so start the app
 *         with .\start.ps1 first.
 *
 * Each request goes through the same door as a real one (POST
 * /api/submissions), so it is validated, saved and analysed by OpenAI like any
 * other. None has photos. The customers are invented and the email addresses
 * use example.com, which never reaches a real inbox.
 *
 * The form values (device_type, causes) are the ones in src/validation.js.
 * Requests 6, 9 and 10 are written to end up in manual review: a safety risk,
 * a description too vague to act on, and a complaint about earlier work.
 */

const DEFAULT_BASE_URL = "http://localhost:7071";

// The address of the app, without any slashes at the end.
const baseUrlArgument = process.argv[2] || DEFAULT_BASE_URL;
const BASE_URL = baseUrlArgument.replace(/\/+$/, "");

// The form's text fields. Each sample request below may leave some out.
const TEXT_FIELD_NAMES = [
  "name",
  "email",
  "device_type",
  "device_other",
  "request",
  "cause_details",
];

const SAMPLE_REQUESTS = [
  {
    name: "Maya Patel",
    email: "maya.patel@example.com",
    device_type: "phone",
    request:
      "I dropped my iPhone 13 on the pavement and the screen is cracked across the " +
      "bottom. The lower third does not respond to touch any more, so I cannot use " +
      "the keyboard properly. The phone still turns on and rings.",
    causes: ["drop"],
    cause_details: "It slipped out of my pocket getting out of the car yesterday.",
  },
  {
    name: "Daniel Okafor",
    email: "daniel.okafor@example.com",
    device_type: "laptop",
    request:
      "My Dell XPS 15 will not turn on at all. No lights, no fan noise, nothing when " +
      "I press the power button. I left it upside down to dry for two days and tried " +
      "a different charger but it made no difference.",
    causes: ["liquid"],
    cause_details: "I knocked a full cup of coffee over the keyboard while it was running.",
  },
  {
    name: "Sofia Rossi",
    email: "sofia.rossi@example.com",
    device_type: "desktop",
    request:
      "My desktop PC powers on and the fans spin, but the monitor says no signal. I " +
      "tried a different HDMI cable and a different monitor and got the same result. " +
      "It was working fine the evening before.",
    causes: ["power"],
    cause_details: "There was a thunderstorm overnight and the power went out twice.",
  },
  {
    name: "James Whitfield",
    email: "james.whitfield@example.com",
    device_type: "tablet",
    request:
      "My iPad Air only charges if I hold the cable at a certain angle, and now it " +
      "barely charges at all. I have tried three different cables and two plugs. The " +
      "battery is at 4 percent and I use it for work.",
    causes: ["wear", "power"],
    cause_details: "It has been getting slowly worse over the last few months.",
  },
  {
    name: "Aisha Rahman",
    email: "aisha.rahman@example.com",
    device_type: "laptop",
    request:
      "My ASUS gaming laptop gets extremely hot and shuts itself off after about 20 " +
      "minutes of playing games. The fans are very loud and the area above the " +
      "keyboard is too hot to touch. It is about three years old and has never been " +
      "cleaned inside.",
    causes: ["heat"],
    cause_details: "",
  },
  {
    name: "Tom Becker",
    email: "tom.becker@example.com",
    device_type: "phone",
    request:
      "The back cover of my Samsung Galaxy S21 is lifting away from the phone and " +
      "there is a visible bulge in the middle. It gets very warm when charging and " +
      "the battery drains in a couple of hours. Is it safe to keep using it?",
    causes: ["heat", "wear"],
    cause_details: "I noticed the bulge a week ago and it seems to be getting bigger.",
  },
  {
    name: "Grace Liu",
    email: "grace.liu@example.com",
    device_type: "other",
    device_other: "Games console (PlayStation 5)",
    request:
      "My PS5 turns on and the light goes white, but the TV shows no picture. The " +
      "HDMI port on the back looks bent and the cable feels loose in it. I tried " +
      "another cable and another TV with no luck.",
    causes: ["drop"],
    cause_details: "Someone tripped over the HDMI cable and yanked it out sideways.",
  },
  {
    name: "Carlos Mendes",
    email: "carlos.mendes@example.com",
    device_type: "laptop",
    request:
      "Since a Windows update last week my HP Pavilion takes about ten minutes to " +
      "start and shows a blue screen once or twice a day. Programs freeze constantly. " +
      "I tried restarting and running the troubleshooter, which found nothing.",
    causes: ["software"],
    cause_details: "It was fine before the update installed itself overnight.",
  },
  {
    name: "Pat Nolan",
    email: "pat.nolan@example.com",
    device_type: "phone",
    request: "its broken, doesnt work properly anymore. pls fix asap",
    causes: ["unknown"],
    cause_details: "",
  },
  {
    name: "Helen Marsh",
    email: "helen.marsh@example.com",
    device_type: "desktop",
    request:
      "You replaced the power supply in my PC two weeks ago and it is now worse than " +
      "before. It restarts randomly and there is a rattling noise from inside the " +
      "case that was not there when I brought it in. I paid for a repair that has " +
      "not worked and I want this put right without being charged again.",
    causes: ["unknown"],
    cause_details: "The problems started the day I got it back from your shop.",
  },
];

/** The response's body as an object, or an empty object if it is not JSON. */
async function readJsonBody(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

/** Send one sample request to the portal's API and return the new ticket's ID. */
async function submitSampleRequest(sampleRequest) {
  const form = new FormData();
  for (const fieldName of TEXT_FIELD_NAMES) {
    const fieldValue = sampleRequest[fieldName] || "";
    form.set(fieldName, fieldValue);
  }
  for (const causeKey of sampleRequest.causes) {
    form.append("causes", causeKey);
  }

  const response = await fetch(`${BASE_URL}/api/submissions`, { method: "POST", body: form });
  const responseBody = await readJsonBody(response);

  if (!response.ok) {
    const errorMessages = responseBody.errors || ["no error message"];
    throw new Error(`${response.status}: ${errorMessages.join(" ")}`);
  }
  return responseBody.id;
}

async function submitEverySampleRequest() {
  const totalCount = SAMPLE_REQUESTS.length;
  let failedCount = 0;

  for (const sampleRequest of SAMPLE_REQUESTS) {
    try {
      const ticketId = await submitSampleRequest(sampleRequest);
      console.log(`${ticketId}  ${sampleRequest.name}`);
    } catch (error) {
      failedCount = failedCount + 1;
      console.error(`FAILED  ${sampleRequest.name}: ${error.message}`);
    }
  }

  const createdCount = totalCount - failedCount;
  console.log(`\n${createdCount} of ${totalCount} requests created at ${BASE_URL}`);
  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

submitEverySampleRequest();
