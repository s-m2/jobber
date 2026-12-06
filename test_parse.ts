import { parseCV } from './src/core/profile-parser.ts';

const profile = parseCV('./workspaces/us/CV.md');

console.log('=== CONTACT ===');
console.log(JSON.stringify(profile.contact, null, 2));

console.log('\n=== EXPERIENCE ===');
profile.experience.forEach((exp, i) => {
  console.log(`\n[${i}] ${exp.title} @ ${exp.company}`);
  console.log(`    Location: ${exp.companyLocation}`);
  console.log(`    Dates: ${exp.startDate} - ${exp.endDate || 'Present'} (isCurrent: ${exp.isCurrent})`);
  console.log(`    Technologies: ${exp.technologies.join(', ')}`);
  console.log(`    Bullets: ${exp.bullets.length}`);
});

console.log('\n=== EDUCATION ===');
console.log(JSON.stringify(profile.education, null, 2));

console.log('\n=== PROJECTS ===');
profile.projects.forEach((proj, i) => {
  console.log(`\n[${i}] ${proj.name}`);
  console.log(`    Description: ${proj.description}`);
  console.log(`    URL: ${proj.url}`);
  console.log(`    Technologies: ${proj.technologies.join(', ')}`);
});

console.log('\n=== SKILLS ===');
console.log(JSON.stringify(profile.skills, null, 2));

console.log('\n=== LANGUAGES ===');
console.log(JSON.stringify(profile.languages, null, 2));

console.log('\n=== FACT INVENTORY ===');
console.log(JSON.stringify(profile.factInventory, null, 2));
