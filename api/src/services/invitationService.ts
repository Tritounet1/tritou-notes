import config from "../config/config";
import { sendEmail } from "../config/mailClient";
import { prisma } from "../config/prismaClient";
import { makeid } from "../utils/utils";

/**
 * Creates (or renews) an invitation for an e-mail and sends it; false when the address already has
 * an account. With onMailFailure, a sending failure is reported there (null returned) instead of thrown.
 */
export const inviteEmail = async (email: string, onMailFailure?: (error: unknown) => void): Promise<boolean | null> => {
  if (await prisma.user.findUnique({ where: { email } })) return false;
  const token = makeid(64);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 jours
  // One pending invitation per address.
  await prisma.invitation.deleteMany({ where: { email } });
  await prisma.invitation.create({ data: { email, token, expires_at: expiresAt } });
  const inviteLink = `${config.frontendUrl}/register?token=${token}`;
  const mail = sendEmail(
    email,
    "Invitation a rejoindre la plateforme",
    `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h1 style="color: #1f2937;">Vous avez ete invite !</h1>
          <p style="color: #4b5563; font-size: 16px;">
            Vous avez ete invite a creer un compte sur notre plateforme.
          </p>
          <p style="color: #4b5563; font-size: 16px;">
            Cliquez sur le bouton ci-dessous pour finaliser votre inscription :
          </p>
          <a href="${inviteLink}"
             style="display: inline-block; background-color: #1f2937; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; margin: 20px 0;">
            Creer mon compte
          </a>
          <p style="color: #9ca3af; font-size: 14px;">
            Ce lien expire dans 7 jours.
          </p>
          <p style="color: #9ca3af; font-size: 12px;">
            Si vous n'avez pas demande cette invitation, ignorez cet email.
          </p>
        </div>
      `,
  );
  if (!onMailFailure) {
    await mail;
    return true;
  }
  return mail.then(
    () => true,
    (error) => {
      onMailFailure(error);
      return null;
    },
  );
};
