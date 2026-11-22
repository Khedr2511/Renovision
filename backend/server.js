console.log("Starting Renovision backend...");

const express = require("express");
const cors = require("cors");

const {
  authRouter,
  adminRouter,
  sessionMiddleware,
  allowedOrigins,
} = require("./auth");

const app = express();
const PORT = 5000;

// Allow the frontend to send login session cookies.
app.use(cors({
  origin(origin, callback) {
    const allowed =
      !origin || allowedOrigins.includes(origin);

    callback(null, allowed);
  },
  credentials: true,
}));

app.use(express.json());
app.use(sessionMiddleware);

// Account and administrator routes.
app.use("/api/auth", authRouter);
app.use("/api/admin", adminRouter);

// Each step has a phase so combined renovation tasks stay in order.
const renovationRules = [
  {
    category: "Painting",
    pattern: /\b(paint\w*|repaint\w*|wall colou?r)\b/,
    materials: [
      "Wall paint",
      "Primer",
      "Wall filler",
      "Paint rollers",
      "Brushes",
      "Protective sheets",
    ],
    professionals: ["Painter"],
    steps: [
      {
        phase: 10,
        title: "Choose the wall colours and paint finish",
      },
      {
        phase: 40,
        title: "Clean the walls and repair cracks after repair work",
      },
      {
        phase: 50,
        title: "Apply primer and allow it to dry",
      },
      {
        phase: 60,
        title: "Paint the walls and allow the coats to dry",
      },
    ],
  },
  {
    category: "Lighting",
    pattern: /\b(light\w*|lamps?|bulbs?|chandeliers?|spotlights?)\b/,
    materials: [
      "Light fixtures",
      "Compatible LED bulbs",
      "Mounting fittings",
    ],
    professionals: ["Electrician"],
    steps: [
      {
        phase: 10,
        title: "Choose the lighting fixtures and their positions",
      },
      {
        phase: 20,
        title: "Have an electrician inspect the existing lighting connections",
      },
      {
        phase: 30,
        title: "Have an electrician complete any required lighting connection work",
      },
      {
        phase: 80,
        title: "Have an electrician install the selected lighting fixtures",
      },
      {
        phase: 90,
        title: "Have an electrician test the installed lights",
      },
    ],
  },
  {
    category: "Plumbing",
    pattern: /\b(plumb\w*|pipes?|faucets?|taps?|sinks?|toilets?|leak\w*|showers?|drains?)\b/,
    materials: [
      "Suitable pipes",
      "Pipe fittings",
      "Plumbing seals",
      "Replacement plumbing fixtures as needed",
    ],
    professionals: ["Plumber"],
    steps: [
      {
        phase: 20,
        title: "Have a plumber inspect the affected pipes and fixtures",
      },
      {
        phase: 30,
        title: "Have a plumber repair or replace the affected pipework",
      },
      {
        phase: 35,
        title: "Have a plumber check repaired pipework for leaks before covering it",
      },
      {
        phase: 80,
        title: "Have a plumber fit the selected replacement fixtures",
      },
      {
        phase: 90,
        title: "Have a plumber test the completed water and drainage connections",
      },
    ],
  },
  {
    category: "Flooring",
    pattern: /\b(floor\w*|tiles?|tiling|laminate|parquet|vinyl|carpets?|hardwood)\b/,
    materials: [
      "Selected flooring material",
      "Subfloor preparation materials",
      "Adhesive or underlay suitable for the selected flooring",
      "Grout if required",
      "Floor trims",
    ],
    professionals: ["Flooring installer"],
    steps: [
      {
        phase: 10,
        title: "Choose the flooring material and confirm the area to be covered",
      },
      {
        phase: 20,
        title: "Have the installer inspect the existing floor and subfloor",
      },
      {
        phase: 25,
        title: "Remove existing flooring where replacement requires it",
      },
      {
        phase: 40,
        title: "Prepare the subfloor after plumbing and electrical repair work",
      },
      {
        phase: 70,
        title: "Install the selected flooring using its required installation method",
      },
      {
        phase: 75,
        title: "Complete floor joints and trims and allow required setting time",
      },
      {
        phase: 90,
        title: "Inspect the finished flooring and check for installation defects",
      },
    ],
  },
  {
    category: "Electrical",
    pattern: /\b(electric\w*|wir(?:e|es|ing)|rewir\w*|sockets?|outlets?|switch(?:es)?|circuits?|breakers?|power points?)\b/,
    materials: [
      "Electrical cables selected by the electrician",
      "Suitable sockets and switches",
      "Electrical boxes and conduit",
      "Circuit protection components if required",
    ],
    professionals: ["Electrician"],
    steps: [
      {
        phase: 10,
        title: "List the required socket, switch and power connection changes",
      },
      {
        phase: 20,
        title: "Have a qualified electrician assess the existing electrical system",
      },
      {
        phase: 30,
        title: "Have the electrician complete the required wiring and circuit work",
      },
      {
        phase: 35,
        title: "Have the electrician inspect concealed electrical work before covering it",
      },
      {
        phase: 80,
        title: "Have the electrician fit the selected sockets and switches",
      },
      {
        phase: 90,
        title: "Have the electrician test and verify the completed electrical work",
      },
    ],
  },
];

// Backend status.
app.get("/", (req, res) => {
  res.json({
    message: "Renovision backend is running!",
  });
});

// Generate a renovation plan.
app.post("/api/renovation-plan", (req, res) => {
  const {
    room,
    length,
    width,
    description,
  } = req.body || {};

  const roomLength = Number(length);
  const roomWidth = Number(width);

  if (
    typeof room !== "string" ||
    !room.trim() ||
    typeof description !== "string" ||
    !description.trim() ||
    !Number.isFinite(roomLength) ||
    !Number.isFinite(roomWidth) ||
    roomLength <= 0 ||
    roomWidth <= 0
  ) {
    return res.status(400).json({
      error:
        "Please provide a room, positive dimensions, and a description.",
    });
  }

  const text = description.toLowerCase();

  const matchingRules = renovationRules.filter((rule) =>
    rule.pattern.test(text)
  );

  if (matchingRules.length === 0) {
    return res.json({
      room: room.trim(),
      categories: ["General Renovation"],
      steps: [
        {
          id: 1,
          title: "Inspect the room",
        },
        {
          id: 2,
          title: "Review the requested changes with a suitable professional",
        },
        {
          id: 3,
          title: "Confirm the renovation scope and prepare a detailed plan",
        },
      ],
      materials: [],
      professionals: [],
    });
  }

  const orderedSteps = [
    {
      phase: 15,
      title: "Clear the work area and protect furniture and surfaces",
    },
    ...matchingRules.flatMap((rule) => rule.steps),
    {
      phase: 100,
      title: "Clean the room and review the completed renovation",
    },
  ];

  orderedSteps.sort(
    (first, second) => first.phase - second.phase
  );

  res.json({
    room: room.trim(),

    categories: matchingRules.map(
      (rule) => rule.category
    ),

    steps: orderedSteps.map((step, index) => ({
      id: index + 1,
      title: step.title,
    })),

    materials: [
      ...new Set(
        matchingRules.flatMap((rule) => rule.materials)
      ),
    ],

    professionals: [
      ...new Set(
        matchingRules.flatMap((rule) => rule.professionals)
      ),
    ],
  });
});

// Handle backend errors.
app.use((error, req, res, next) => {
  console.error(
    "Backend request failed.",
    error.code || error.name
  );

  if (res.headersSent) {
    return next(error);
  }

  const status = error.status === 400 ? 400 : 500;

  res.status(status).json({
    error: status === 400
      ? "The request contains invalid JSON."
      : "Something went wrong. Please try again.",
  });
});

app.listen(PORT, () => {
  console.log(
    `Renovision backend running on http://localhost:${PORT}`
  );
});