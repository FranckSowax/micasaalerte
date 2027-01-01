// Message par défaut de la relance des inscrits sans paiement.
// WHY: module sans dépendance, importable par la page (code navigateur) comme par le serveur.

/** Longueur maximale du modèle de message (avant insertion du prénom et du lien). */
export const UNPAID_MAX_TEMPLATE = 900;

// Une idée par ligne : par e-mail, la première ligne après « Bonjour » devient l'objet, et le lien
// seul sur sa ligne devient un bouton.
export const DEFAULT_UNPAID_MESSAGE =
  "Bonjour {prénom},\n\nVotre alerte logement est prête, mais votre accès n'est pas encore activé.\nVous ne recevez donc pas les annonces qui correspondent à votre recherche.\n\nPour 1 000 FCFA la semaine (promo prix unique), activez-le ici :\n{lien}\n\nVous payez par Airtel Money ou Moov Money, sans engagement.\nL'équipe Mi Casa Gabon";
