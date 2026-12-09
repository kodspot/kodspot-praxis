// Profiles (Kishan, 9 Dec 2026).
export const pr = {
  title: 'Profile',
  lead: 'What your college asks you to share. Only you, the principal and the professors who teach you can see it.',
  completeTitle: 'Complete your profile',
  completeLead:
    'Your college asks for these before you start. You can change them later from your account menu.',
  loading: 'Loading the profile',
  unreachable: 'The profile could not be loaded.',
  save: 'Save',
  saved: 'Saved.',
  continue: 'Continue',
  required: 'Required by your college',
  nothingAsked: 'Your college does not ask for anything here at the moment.',
  notGiven: 'Not given',
  choose: 'Choose',
  gender: 'Gender',
  genders: {
    female: 'Female',
    male: 'Male',
    other: 'Other',
    prefer_not_to_say: 'Prefer not to say',
  } as Record<string, string>,
  phone: 'Phone number',
  phoneHint: 'With the country code, such as +91, if it is not an Indian number.',
  guardian: 'Parent or guardian',
  guardianName: 'Their name',
  guardianRelation: 'They are your',
  relations: {
    mother: 'Mother',
    father: 'Father',
    guardian: 'Guardian',
    other: 'Other',
  } as Record<string, string>,
  guardianPhone: 'Their phone number',
  bloodGroup: 'Blood group',
  bloodGroupHint: 'For an emergency in the kitchen.',
  settings: {
    title: 'Profiles',
    lead: 'What your college asks people to fill in. Required fields are asked of students before they start; staff may fill them in too. A hidden field is neither asked for nor shown; what people gave before is kept, and shows again if you ask for it again.',
    loading: 'Loading the profile settings',
    unreachable: 'The profile settings could not be loaded.',
    modes: { required: 'Required', optional: 'Optional', hidden: 'Hidden' } as Record<
      string,
      string
    >,
    groups: {
      gender: 'Gender',
      phone: 'Phone number',
      guardian: 'Parent or guardian’s contact (students)',
      bloodGroup: 'Blood group',
    } as Record<string, string>,
  },
};
