export default {
  brand: 'SCADA From Zero',
  startCourse: 'Start the course',
  continue: 'Continue',
  courseMap: 'Course map',
  mapSub: (m, l) => `${m} modules · ${l} lessons ready`,
  nextStep: 'Next ›',
  prevStep: '‹ Back',
  step: 'Step',
  of: 'of',
  theme: '🌙/☀️',
  hero: {
    title: 'How does a plant actually run?',
    sub: 'An interactive SCADA course: every concept is an animated diagram you step through — tanks, pumps and valves up to PLCs, HMIs and alarms. No prior knowledge needed.',
  },
  chapters: { problem: 'Problem', solution: 'Solution', technique: 'Technique', pitfall: 'Pitfall' },
  metrics: {
    level: 'Tank level', pump: 'Pump', scan: 'Scan time', scans: 'Scans',
    flow: 'Flow', alarms: 'Alarms', mode: 'Mode', errors: 'Spills',
    line: 'Line', bottles: 'Bottles', capping: 'Capping',
    setpoint: 'Setpoint', target: 'Target', output: 'Output', error: 'Error', demand: 'Demand',
    peak: 'Peak', integral: 'Integral',
    sensor: 'Sensor signal', prox: 'Bottle prox', spill: 'Spilled',
  },
  lessons: {
    'scan-cycle': { title: 'The scan cycle: Read — Think — Write' },
    'tank-control': { title: 'Keeping a tank in band' },
  },
}
