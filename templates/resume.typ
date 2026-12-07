// ATS-friendly, single-column resume template for Typst
// Compile with: typst compile resume.typ resume.pdf

// ============================================================================
// Color Constants
// ============================================================================
#let primary-color = rgb(26, 26, 46)      // #1a1a2e
#let secondary-color = rgb(58, 58, 94)    // #3a3a5e
#let accent-color = rgb(37, 99, 235)      // #2563eb
#let muted-color = rgb(102, 102, 102)     // #666666

// ============================================================================
// Data (injected by typst-renderer.ts as Typst dictionary)
// ============================================================================
// __RESUME_DATA_START__
#let resume-data = (
  contact: (
    fullName: "",
    headline: none,
    location: "",
    phone: none,
    email: "",
    linkedin: none,
    github: none,
    citizenship: (),
    workAuthorization: (us: (), eu: ()),
    workAuthSummary: none,
  ),
  summary: "",
  experience: (),
  education: (),
  skills: (
    languages: (),
    frontend: (),
    backend: (),
    databases: (),
    cloudDevOps: (),
    testing: (),
    architecture: (),
    other: (),
  ),
  projects: (),
  languages: (),
  announceJobber: false,
  announceJobberUrl: none,
  announceJobberText: none,
)
// __RESUME_DATA_END__

// ============================================================================
// Helper Functions
// ============================================================================

#let format-date(date-str) = {
  if date-str == "" { return "" }
  let parts = date-str.split("-")
  if parts.len() == 2 {
    let months = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
    let year = parts.at(0)
    let month = int(parts.at(1))
    if month >= 1 and month <= 12 {
      return months.at(month - 1) + " " + year
    }
  }
  return date-str
}

#let format-date-range(start, end, is-current) = {
  let start-fmt = format-date(start)
  if is-current {
    return start-fmt + " – Present"
  } else if end != none and end != "" {
    return start-fmt + " – " + format-date(end)
  } else {
    return start-fmt
  }
}

#let section-title(title) = {
  text(size: 12pt, weight: 700, fill: primary-color, upper(title))
  h(1fr)
  line(length: 100%, stroke: 1pt + accent-color)
  v(8pt)
}

#let entry-header(title, company, location, date) = {
  v(4pt)
  grid(
    columns: (1fr, auto),
    column-gutter: 8pt,
    [
      #text(weight: 600, size: 10.5pt)[#title]
      #if company != none and company != "" [
        #text(size: 10.5pt, fill: secondary-color)[ · #company]
      ]
      #if location != none and location != "" [
        #text(size: 9.5pt, fill: muted-color)[ · #location]
      ]
    ],
    if date != none and date != "" {
      align(right, text(size: 9.5pt, fill: muted-color)[#date])
    },
  )
  v(4pt)
}

#let bullet-list(items) = {
  for item in items {
    text(size: 10pt)[• #item]
    v(2pt)
  }
}

#let tech-line(techs) = {
  if techs.len() > 0 {
    text(size: 9pt, fill: muted-color, style: "italic")[Technologies: #techs.join(", ")]
    v(4pt)
  }
}

#let skill-group(name, skills) = {
  if skills.len() > 0 {
    v(4pt)
    text(weight: 600, size: 10pt)[#name]
    v(2pt)
    text(size: 10pt)[#skills.join(", ")]
    v(6pt)
  }
}

#let render-projects(projects) = {
  if projects.len() == 0 { return none }
  let content = []
  for proj in projects {
    content += [#v(4pt) #text(weight: 600, size: 10.5pt)[#proj.name]\ ]
    if proj.description != none and proj.description != "" {
      content += [#text(size: 10pt)[#proj.description] #v(2pt)]
    }
    if proj.technologies.len() > 0 {
      content += [#text(size: 9pt, fill: muted-color, style: "italic")[Technologies: #proj.technologies.join(", ")] #v(2pt)]
    }
    if proj.url != none and proj.url != "" {
      content += [#text(size: 9pt, fill: accent-color)[#link(proj.url)[#proj.url]] #v(2pt)]
    }
    content += [#v(8pt)]
  }
  return content
}

#let render-languages(languages) = {
  if languages.len() == 0 { return none }
  let content = []
  for lang in languages {
    content += [#v(4pt) #text(weight: 600, size: 10pt)[#lang.language]#text(size: 10pt)[: #lang.proficiency]]
    if lang.details != none and lang.details != "" {
      content += [#text(size: 10pt, fill: muted-color)[ (#lang.details)]]
    }
  }
  return content
}

// ============================================================================
// Main Document
// ============================================================================

#set page(
  paper: "us-letter",
  margin: (left: 1in, right: 1in, top: 0.8in, bottom: 0.8in),
)

#set text(
  font: "DejaVu Sans",
  size: 10.5pt,
  fill: primary-color,
)

// --- HEADER ---
#let c = resume-data.contact
#align(center)[
  #text(size: 24pt, weight: 700, fill: primary-color)[#c.fullName]
  #v(4pt)
  #if c.headline != none {
    text(size: 12pt, fill: secondary-color, weight: 500)[#c.headline]
    v(6pt)
  }
  #text(size: 10pt, fill: secondary-color)[
    #c.location
    #if c.phone != none { " | " + c.phone }
    #if c.email != none { " | " + link("mailto:" + c.email)[#c.email] }
    #if c.linkedin != none { " | " + link(c.linkedin)[LinkedIn] }
    #if c.github != none { " | " + link(c.github)[GitHub] }
  ]
  #v(4pt)
  #if c.workAuthSummary != none and c.workAuthSummary != "" {
    text(size: 9pt, fill: muted-color)[#c.workAuthSummary]
    v(4pt)
  }
  #line(length: 100%, stroke: 1pt + accent-color)
  #v(12pt)
]

// --- SUMMARY ---
#if resume-data.summary != "" {
  section-title("PROFESSIONAL SUMMARY")
  text(size: 10.5pt)[#resume-data.summary]
  v(12pt)
}

// --- EXPERIENCE ---
#if resume-data.experience.len() > 0 {
  section-title("EXPERIENCE")
  for exp in resume-data.experience {
    entry-header(
      exp.title,
      exp.company,
      exp.companyLocation,
      format-date-range(exp.startDate, exp.endDate, exp.isCurrent)
    )
    bullet-list(exp.bullets)
    tech-line(exp.technologies)
    v(8pt)
  }
}

// --- EDUCATION ---
#if resume-data.education.len() > 0 {
  section-title("EDUCATION")
  for edu in resume-data.education {
    let date-range = if edu.endDate != none and edu.endDate != "" {
      edu.startDate + " – " + edu.endDate
    } else {
      edu.startDate
    }
    entry-header(
      edu.degree,
      edu.institution,
      edu.location,
      date-range
    )
    if edu.thesis != none and edu.thesis != "" {
      text(size: 10pt, style: "italic")[Thesis: #edu.thesis]
      v(4pt)
    }
    v(8pt)
  }
}

// --- SKILLS ---
#if resume-data.skills.languages.len() > 0 or resume-data.skills.frontend.len() > 0 or resume-data.skills.backend.len() > 0 or resume-data.skills.databases.len() > 0 or resume-data.skills.cloudDevOps.len() > 0 or resume-data.skills.testing.len() > 0 or resume-data.skills.architecture.len() > 0 or resume-data.skills.other.len() > 0 {
  section-title("TECHNICAL SKILLS")
  skill-group("Languages", resume-data.skills.languages)
  skill-group("Frontend", resume-data.skills.frontend)
  skill-group("Backend", resume-data.skills.backend)
  skill-group("Databases", resume-data.skills.databases)
  skill-group("Cloud & DevOps", resume-data.skills.cloudDevOps)
  skill-group("Testing", resume-data.skills.testing)
  skill-group("Architecture", resume-data.skills.architecture)
  skill-group("Other", resume-data.skills.other)
  v(6pt)
}

// --- PROJECTS ---
#let projects-content = render-projects(resume-data.projects)
#if projects-content != none {
  section-title("SELECTED PROJECTS")
  projects-content
}

// --- LANGUAGES ---
#let languages-content = render-languages(resume-data.languages)
#if languages-content != none {
  section-title("LANGUAGES")
  languages-content
}

// --- ANNOUNCE JOBBER FOOTER ---
#if resume-data.announceJobber {
  v(12pt)
  let footer-text = if resume-data.announceJobberText != none { resume-data.announceJobberText } else { "Found, tailored, and submitted by my autonomous job application bot — Jobber" }
  let footer-url = if resume-data.announceJobberUrl != none { resume-data.announceJobberUrl } else { "https://github.com/jobber" }
  text(size: 7.5pt, fill: muted-color, style: "italic", align: center)[#footer-text #link(footer-url)[#footer-url]]
}