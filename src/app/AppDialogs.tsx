import { useState, type Dispatch, type SetStateAction } from "react";
import { AccountModal } from "../components/AccountControls";
import { FolderAddressDialog } from "../components/FolderAddressDialog";
import { ChooseFolderPrompt } from "../components/ChooseFolderPrompt";
import { ProjectLearningModal } from "../components/ProjectLearningModal";
import { Modal } from "../components/ui";
import {
  WorkspaceTree,
  type WorkspaceTreeProps,
} from "../components/WorkspaceTree";
import type { AccountUser } from "../auth/firebase-auth";
import type { HomeState } from "../engine/home-service";
import type { VaultState } from "../engine/types";
import type { BannerScope, PendingHome, AccountDialog, StatusBanner } from "./types";

export interface AppDialogsProps {
  busy: boolean;
  home: HomeState | null;
  homeView: boolean;
  vaultState: VaultState | null;
  treeProps: WorkspaceTreeProps;
  pendingHome: PendingHome | null;
  setPendingHome: Dispatch<SetStateAction<PendingHome | null>>;
  connectHome: (create: boolean) => Promise<void>;
  setBannerScope: Dispatch<SetStateAction<BannerScope>>;
  setStatusBanner: Dispatch<SetStateAction<StatusBanner | null>>;
  onCompleteHomeSetup: (path: string) => Promise<void>;
  addressPrompt: { resolve: (saved: boolean) => void } | null;
  settleAddressPrompt: (saved: boolean) => void;
  onSaveHomeAddressFromPrompt: (path: string) => Promise<void>;
  learningOpen: boolean;
  setLearningOpen: Dispatch<SetStateAction<boolean>>;
  explorerOpen: boolean;
  setExplorerOpen: Dispatch<SetStateAction<boolean>>;
  accountDialog: AccountDialog | null;
  setAccountDialog: Dispatch<SetStateAction<AccountDialog | null>>;
  accountUser: AccountUser | null;
  driveBackupAvailable?: boolean;
  signOutPending: boolean;
  onSignOut: () => void;
  handleContinueWithGoogle: () => Promise<void>;
  handleSubmitEmailAuth: (
    mode: "sign-in" | "create-account",
    email: string,
    password: string,
  ) => Promise<void>;
  handleForgotPassword: (email: string) => Promise<void>;
}

/** Dialogs hosted by the shell: home address, learning, folder browser and sign-in. */
export function AppDialogs({
  busy,
  home,
  homeView,
  vaultState,
  treeProps,
  pendingHome,
  setPendingHome,
  connectHome,
  setBannerScope,
  setStatusBanner,
  onCompleteHomeSetup,
  addressPrompt,
  settleAddressPrompt,
  onSaveHomeAddressFromPrompt,
  learningOpen,
  setLearningOpen,
  explorerOpen,
  setExplorerOpen,
  accountDialog,
  setAccountDialog,
  accountUser,
  driveBackupAvailable = false,
  signOutPending,
  onSignOut,
  handleContinueWithGoogle,
  handleSubmitEmailAuth,
  handleForgotPassword,
}: AppDialogsProps) {
  // Back from the address step shows the folder instructions again before the picker.
  const [rechoosing, setRechoosing] = useState("");
  return (
    <>
      {pendingHome && rechoosing === pendingHome.requestId ? (
        <ChooseFolderPrompt
          title="Choose a different folder"
          onCancel={() => setRechoosing("")}
          onChoose={() => {
            const create = pendingHome.create;
            setPendingHome(null);
            void connectHome(create).catch((error) => {
              setBannerScope("workspace");
              setStatusBanner({ type: "error", message: String(error) });
            });
          }}
        >
          <p>
            {pendingHome.create
              ? "Use a dedicated empty folder, for example a new folder named Cadtree."
              : "Choose your existing cAdtree home folder."}
          </p>
        </ChooseFolderPrompt>
      ) : pendingHome ? (
        <FolderAddressDialog
          key={pendingHome.requestId}
          home
          folderName={pendingHome.root.name}
          onSave={onCompleteHomeSetup}
          onCancel={() => setPendingHome(null)}
          onBack={() => setRechoosing(pendingHome.requestId)}
        />
      ) : null}
      {addressPrompt && home ? (
        <FolderAddressDialog
          home
          folderName={home.root.name}
          title="Add your cAdtree home address"
          intro="cAdtree needs the full address to keep paths within Windows' limit; the browser can't read it."
          onSave={onSaveHomeAddressFromPrompt}
          onCancel={() => {
            settleAddressPrompt(false);
          }}
        />
      ) : null}
      {learningOpen ? (
        <ProjectLearningModal busy={busy} onClose={() => setLearningOpen(false)} />
      ) : null}
      {explorerOpen ? (
        <Modal
          title="Browse folders"
          busy={busy}
          onClose={() => setExplorerOpen(false)}
        >
          <div className="mobile-workspace-tree">
            <WorkspaceTree {...treeProps} />
          </div>
        </Modal>
      ) : null}
      {accountDialog ? (
        <AccountModal
          user={accountUser}
          driveBackupAvailable={driveBackupAvailable}
          signOutPending={signOutPending}
          onSignOut={onSignOut}
          signingIn={accountDialog.signingIn}
          error={accountDialog.error}
          info={accountDialog.info}
          onContinueWithGoogle={() => {
            void handleContinueWithGoogle();
          }}
          onSubmitEmail={(mode, email, password) => {
            void handleSubmitEmailAuth(mode, email, password);
          }}
          onForgotPassword={(email) => {
            void handleForgotPassword(email);
          }}
          onClearFeedback={() => {
            setAccountDialog((prev) =>
              prev ? { ...prev, error: null, info: null } : null,
            );
          }}
          onCancel={() => {
            if (!accountDialog.signingIn) setAccountDialog(null);
          }}
        />
      ) : null}
    </>
  );
}
