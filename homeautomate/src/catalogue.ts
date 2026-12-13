import type { IconName } from './icons';

/**
 * Product & service catalogue for Preyone Home.
 * Package copy and prices are the published offer (Dec 2026); gadget badges
 * state which package(s) include each device so nothing is oversold.
 */

export interface PackageTier {
  id: string;
  name: string;
  level: string;
  bestFor: string;
  blurb: string;
  price: string;
  priceNote: string;
  leadTime?: string;
  features: string[];
  featured?: boolean;
  cta: string;
}

export const PACKAGES: PackageTier[] = [
  {
    id: 'starter',
    name: 'Smart Starter',
    level: 'Entry level',
    bestFor: 'Best for 1–2 bed flats and rentals',
    blurb: 'The quickest way to make your home smart. Great for apartments, rentals and first-time buyers.',
    price: 'from $1,500',
    priceNote: 'installed',
    features: [
      'Smart hub to control all devices from one app',
      'Smart switches — control by voice or phone from anywhere',
      'Automated curtains, open and close on a schedule',
      'Smart Life app setup and Google Home',
      'Google smart speaker included',
      'Ceiling speakers',
      'Smart lock — keyless entry by code or phone',
      'Video intercom — see your gate from your phone',
      'CCTV cameras — watch your home from anywhere',
      'Ready to install',
    ],
    cta: 'Start with Starter',
  },
  {
    id: 'premium',
    name: 'Premium Smart Home',
    level: 'Full whole-home',
    bestFor: 'Best for 3–4 bed family homes',
    blurb: 'Full whole-home control with unlimited automations. Works online and offline.',
    price: 'from $3,000',
    priceNote: 'installed',
    leadTime: 'Sourced in 1–2 weeks',
    features: [
      'Powerful local hub — no cloud fees or subscriptions',
      'Smart switches — control by voice or phone from anywhere',
      'Automated curtains, open and close on a schedule',
      'Works with Google, Apple HomeKit, Amazon Alexa and Home Assistant',
      'Google smart speaker included',
      'Ceiling speakers',
      'Smart lock — keyless entry by code or phone',
      'Video intercom and automated gate control',
      'CCTV cameras — watch your home from anywhere',
      'Unlimited automations, works online and offline',
      'Automated garage door',
      'Smart window frosting — go from clear to frosted instantly',
    ],
    featured: true,
    cta: 'Go Premium',
  },
];

export interface Gadget {
  icon: IconName;
  name: string;
  blurb: string;
  tone: 'cyan' | 'green' | 'amber' | 'sky';
  includes: string;
}

export const GADGETS: Gadget[] = [
  {
    icon: 'hub',
    name: 'Smart Hub',
    blurb: 'One local brain for every switch, lock, curtain and camera — Premium runs fully offline with no cloud fees.',
    tone: 'cyan',
    includes: 'Starter + Premium',
  },
  {
    icon: 'bolt',
    name: 'Smart Switches & Dimmers',
    blurb: 'Voice or phone control from anywhere, schedules and whole-house scenes like Movie Night or Away.',
    tone: 'amber',
    includes: 'Starter + Premium',
  },
  {
    icon: 'curtain',
    name: 'Automated Curtains & Blinds',
    blurb: 'Open with the sunrise, close for privacy at night — scheduled, voiced or scene-driven.',
    tone: 'sky',
    includes: 'Starter + Premium',
  },
  {
    icon: 'lock',
    name: 'Keyless Smart Lock',
    blurb: 'Code, phone or guest access with a full entry audit trail. No keys, no lockouts.',
    tone: 'green',
    includes: 'Starter + Premium',
  },
  {
    icon: 'intercom',
    name: 'Video Intercom & Gate',
    blurb: 'See and speak to visitors at the gate from your phone. Premium adds automated gate control.',
    tone: 'cyan',
    includes: 'Starter + Premium',
  },
  {
    icon: 'camera',
    name: 'CCTV Cameras',
    blurb: 'Watch your home from anywhere, with motion events and secure local recording options.',
    tone: 'green',
    includes: 'Starter + Premium',
  },
  {
    icon: 'speaker',
    name: 'Ceiling Speakers + Google Speaker',
    blurb: 'Whole-home audio with a Google smart speaker included in every package.',
    tone: 'sky',
    includes: 'Starter + Premium',
  },
  {
    icon: 'garage',
    name: 'Automated Garage Door',
    blurb: 'Open and close from your phone or a scene, with status alerts if it is left open.',
    tone: 'amber',
    includes: 'Premium',
  },
  {
    icon: 'frost',
    name: 'Smart Window Frosting',
    blurb: 'Switch glass from clear to frosted instantly for privacy or heat control.',
    tone: 'cyan',
    includes: 'Premium',
  },
  {
    icon: 'climate',
    name: 'Climate & Geyser Control',
    blurb: 'Room-by-room temperature bands and geyser scheduling that keep comfort up and bills down.',
    tone: 'sky',
    includes: 'Preyone Home platform',
  },
  {
    icon: 'energy',
    name: 'Energy Metering',
    blurb: 'Live kWh by area with load-shedding patterns — know what is drawing power before the meter does.',
    tone: 'amber',
    includes: 'Preyone Home platform',
  },
  {
    icon: 'satellite',
    name: 'Starlink Gateway Watch',
    blurb: 'Uptime, latency and throughput sampled continuously, with failover alerts when the link drops.',
    tone: 'green',
    includes: 'Preyone Home platform',
  },
  {
    icon: 'shield',
    name: 'Sensors & Security',
    blurb: 'Presence, opening and environmental sensors feeding armed/disarmed scenes and alerts.',
    tone: 'cyan',
    includes: 'Preyone Home platform',
  },
  {
    icon: 'sensor',
    name: 'Voice & App Control',
    blurb: 'Google Home, Amazon Alexa, Apple HomeKit and Home Assistant on Premium — one app everywhere else.',
    tone: 'sky',
    includes: 'Starter + Premium',
  },
];

export interface HouseService {
  step: string;
  title: string;
  body: string;
}

export const SERVICES: HouseService[] = [
  {
    step: '01',
    title: 'Home mapping visit',
    body: 'We walk the house with you — rooms, wiring, curtains, gates and routines — and note exactly what should respond to what.',
  },
  {
    step: '02',
    title: 'Design & fixed quote',
    body: 'A clear scope with devices, bridges and scenes priced upfront. Starter from $1,500 installed; Premium from $3,000 installed.',
  },
  {
    step: '03',
    title: 'Professional installation',
    body: 'Switches, motors, locks, speakers and cameras fitted, labelled and tested — most homes are live in a single visit.',
  },
  {
    step: '04',
    title: 'Scenes & automations',
    body: 'Good Morning, Away, Movie Night, Load-Shedding — programmed around how your household actually lives.',
  },
  {
    step: '05',
    title: 'App & voice setup',
    body: 'Smart Life and Google Home on Starter; Google, Alexa, HomeKit and Home Assistant on Premium — signed in and tested with you.',
  },
  {
    step: '06',
    title: 'Handover & support',
    body: 'Training for the whole household, a labelled dashboard, and ongoing support from the Preyone Home team.',
  },
];
