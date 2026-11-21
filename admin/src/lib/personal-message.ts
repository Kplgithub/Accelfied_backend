/** A ready message to paste into WhatsApp or an email. The admin can change it before copying. */
export function personalMessage(companyName: string, url: string): string {
  return [
    `Hi ${companyName} team,`,
    '',
    `I would like to invite you to list ${companyName} on Accelfied, a directory where clients across India find trusted IT and digital companies through checked client reviews.`,
    '',
    'Listing is free and takes about 5 minutes. Once you are listed, you can ask your past clients for reviews and start getting project enquiries.',
    '',
    `List your company here: ${url}`,
    '',
    'Happy to help if you have any questions.',
  ].join('\n');
}
