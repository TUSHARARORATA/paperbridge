// For uploaded forms only: guess which test-person value fits a field from its label. Demo helper.
const RULES = [
  [/first|given/, "first_name"], [/last|surname|family/, "last_name"],
  [/emergency|contact name|next of kin/, "contact_name"], [/relationship/, "relationship"],
  [/contact phone|emergency.*phone/, "contact_phone"], [/birth|dob/, "dob"],
  [/date/, "signed_date"], [/e-?mail/, "email"], [/phone|mobile|tel/, "phone"],
  [/zip|post ?code|postal|pin/, "zip"], [/state|province/, "state"], [/city|town/, "city"],
  [/address|street/, "street"], [/allerg/, "allergies"], [/medic/, "medicines"],
  [/name|signature/, "full_name"],
];

export function guessAnswer(field, person) {
  if (field.type === "checkbox") return false;
  if (field.type === "signature") return person.full_name ?? "";
  const l = `${field.label} ${field.group}`.toLowerCase();
  for (const [re, key] of RULES) if (re.test(l)) return person[key] ?? "";
  return "";
}
