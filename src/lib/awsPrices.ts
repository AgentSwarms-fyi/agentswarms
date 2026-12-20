// What AWS charges a month for the base of an install, by region, for the front
// page: one machine (the `tiny` size), and the cheapest highly available one
// (`xsmall`, whichever of its targets costs least there). Worked out by
// deploy/aws/scripts/estimate.py; a test holds these to its estimates.json.
export const AWS_BASE = [
  { id: "us-east-1", name: "N. Virginia", one: 115, ha: 250 },
  { id: "eu-west-2", name: "London", one: 125, ha: 270 },
  { id: "eu-west-1", name: "Ireland", one: 125, ha: 265 },
  { id: "eu-central-1", name: "Frankfurt", one: 130, ha: 275 },
  { id: "ap-south-1", name: "Mumbai", one: 80, ha: 225 },
  { id: "ap-southeast-1", name: "Singapore", one: 140, ha: 295 },
];
