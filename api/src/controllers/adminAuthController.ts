import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import { PASSWORD_RULE, validEmail, validPassword, validUsername } from "../utils/credentials";
import { ipFailures } from "../utils/failureLimiter";
import { hashPassword } from "../utils/bcryptUtils";
import { setAuthCookie } from "../utils/cookieUtils";
import { createToken } from "../utils/jwtUtils";
import { inviteEmail } from "../services/invitationService";

// Envoyer une invitation par email
export const sendInvitation = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email } = req.body ?? {};

    if (!validEmail(email)) {
      res.status(400).json({ message: "Adresse e-mail valide requise" });
      return;
    }
    if (!(await inviteEmail(email))) {
      res.status(400).json({ message: "Cet e-mail est déjà utilisé" });
      return;
    }
    res.status(201).json({ message: "Invitation envoyée" });
  } catch (error) {
    next(error);
  }
};

/** Invitations from a list of e-mails (a pasted list or a CSV column): each address once, at most 100. */
export const sendInvitations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // A list, or text (one address per line, or separated by commas / semicolons).
    const input = req.body?.emails ?? req.body?.email;
    const raw: unknown[] = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\s,;]+/) : [];
    const emails = [...new Set(raw.filter((value): value is string => typeof value === "string").map((value) => value.trim().toLowerCase()).filter(Boolean))];
    if (!emails.length) {
      res.status(400).json({ message: "Aucune adresse e-mail" });
      return;
    }
    if (emails.length > 100) {
      res.status(400).json({ message: "100 invitations au maximum à la fois" });
      return;
    }
    const result = { sent: [] as string[], existing: [] as string[], invalid: [] as string[], failed: [] as string[] };
    for (const email of emails) {
      if (!validEmail(email)) result.invalid.push(email);
      else {
        // A database failure stops everything; an e-mail that could not be sent is reported.
        const sent = await inviteEmail(email, () => result.failed.push(email));
        if (sent !== null) (sent ? result.sent : result.existing).push(email);
      }
    }
    res.status(result.sent.length ? 201 : 200).json(result);
  } catch (error) {
    next(error);
  }
};

// Verifier si un token d'invitation est valide
export const verifyInvitation = async (
  req: Request<{ token: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const token = req.params.token;

    // Unknown tokens count as failed attempts: guessing invitation links is throttled.
    const attempts = `invitation:${req.ip}`;
    const wait = ipFailures.retryAfter(attempts);
    if (wait > 0) {
      res.setHeader("Retry-After", String(wait));
      res.status(429).json({ message: `Trop de tentatives. Réessayez dans ${Math.ceil(wait / 60)} min.` });
      return;
    }
    const invitation = await prisma.invitation.findUnique({ where: { token } });

    if (!invitation) {
      ipFailures.fail(attempts);
      res.status(404).json({ message: "Invitation introuvable" });
      return;
    }

    if (invitation.used) {
      res.status(400).json({ message: "Cette invitation a déjà été utilisée" });
      return;
    }

    if (new Date() > invitation.expires_at) {
      res.status(400).json({ message: "Cette invitation a expiré" });
      return;
    }

    res.json({ email: invitation.email });
  } catch (error) {
    next(error);
  }
};

// Inscription via une invitation
export const registerWithInvitation = async (
  req: Request<{ token: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const token = req.params.token;
    const { username, password } = req.body ?? {};
    if (!validUsername(username)) {
      res.status(400).json({ message: "Nom d'utilisateur requis (50 caractères maximum)." });
      return;
    }
    if (!validPassword(password)) {
      res.status(400).json({ message: PASSWORD_RULE });
      return;
    }

    // Verifier l'invitation
    // Unknown tokens count as failed attempts: guessing invitation links is throttled.
    const attempts = `invitation:${req.ip}`;
    const wait = ipFailures.retryAfter(attempts);
    if (wait > 0) {
      res.setHeader("Retry-After", String(wait));
      res.status(429).json({ message: `Trop de tentatives. Réessayez dans ${Math.ceil(wait / 60)} min.` });
      return;
    }
    const invitation = await prisma.invitation.findUnique({ where: { token } });

    if (!invitation) {
      ipFailures.fail(attempts);
      res.status(404).json({ message: "Invitation introuvable" });
      return;
    }

    if (invitation.used) {
      res.status(400).json({ message: "Cette invitation a déjà été utilisée" });
      return;
    }

    if (new Date() > invitation.expires_at) {
      res.status(400).json({ message: "Cette invitation a expiré" });
      return;
    }

    // Verifier si l'email est deja utilise
    const existingUser = await prisma.user.findUnique({
      where: { email: invitation.email },
    });
    if (existingUser) {
      res.status(400).json({ message: "Cet e-mail est déjà utilisé" });
      return;
    }

    const hashedPassword = await hashPassword(password);

    // Claiming the invitation and creating the account succeed or fail together; the
    // conditional claim makes two simultaneous registrations with one token impossible.
    const created = await prisma.$transaction(async (tx) => {
      const claimed = await tx.invitation.updateMany({ where: { token, used: false }, data: { used: true } });
      if (claimed.count === 0) return null;
      return tx.user.create({
        data: {
          email: invitation.email,
          username: username.trim(),
          password: hashedPassword,
          role: "USER",
          userPermissions: { create: { createDocument: true, modifyDocument: true, deleteDocument: true } },
        },
        include: { userPermissions: true },
      });
    });
    if (!created) {
      res.status(400).json({ message: "Cette invitation a déjà été utilisée" });
      return;
    }
    const { userPermissions, ...user } = created;

    // Generer le token JWT et le mettre dans un cookie
    const jwtToken = createToken(
      user.id.toString(),
      user.username,
      user.email,
      user.role,
      user.tokenVersion,
    );

    if (!jwtToken) {
      throw new Error("Erreur lors de la creation du token");
    }

    setAuthCookie(res, jwtToken);

    res.status(201).json({
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        userPermissions,
      },
    });
  } catch (error) {
    next(error);
  }
};
