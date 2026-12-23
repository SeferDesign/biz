import AuthenticationServices
import SwiftUI
import SeferBrand

struct SignInView: View {
    @Environment(AppSession.self) private var session
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession

    @State private var server = ""
    @State private var isWorking = false
    @State private var error: String?
    @State private var showServer = false

    #if DEBUG
    @State private var email = ""
    @State private var password = ""
    @State private var otp = ""
    #endif

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(spacing: 10) {
                        Lucide("landmark", size: 30).foregroundStyle(Theme.accent).accessibilityHidden(true)
                        Text("Biz").font(Theme.title).tracking(-0.5).foregroundStyle(Theme.primary)
                        Text("Invoices, time and expenses for Sefer Design Co.").font(Theme.body).foregroundStyle(Theme.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .listRowBackground(Color.clear)
                }
                Section {
                    Button {
                        Task { await signIn() }
                    } label: {
                        HStack {
                            Spacer()
                            if isWorking { ProgressView() } else { Text("Sign In").fontWeight(.semibold).foregroundStyle(Theme.onAccent) }
                            Spacer()
                        }
                    }
                    .disabled(isWorking)
                    .listRowBackground(Theme.accent)
                } footer: {
                    Text("Signing in opens the Biz sign-in page in a secure sheet, so saved passwords, passkeys and two-factor codes work as they do on the web. This device then shows up under Settings › API Keys › Connected apps, where you can disconnect it at any time.")
                }

                Section {
                    DisclosureGroup("Server", isExpanded: $showServer) {
                        TextField("Server address", text: $server)
                            #if os(iOS)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            #endif
                            .autocorrectionDisabled()
                    }
                }

                if let error {
                    Section { Label(error, icon: "triangle-alert").foregroundStyle(Theme.danger) }
                        .accessibilityAddTraits(.isStaticText)
                }

                #if DEBUG
                Section("Debug: sign in with a password") {
                    TextField("Email", text: $email)
                        #if os(iOS)
                        .textContentType(.username)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        #endif
                        .autocorrectionDisabled()
                    SecureField("Password", text: $password)
                        #if os(iOS)
                        .textContentType(.password)
                        #endif
                    TextField("Two-factor code (if you use one)", text: $otp)
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        .textContentType(.oneTimeCode)
                        #endif
                        .autocorrectionDisabled()
                    Button("Sign In with Password") { Task { await signInWithPassword() } }
                        .disabled(isWorking || email.nilIfBlank == nil || password.isEmpty)
                }
                #endif
            }
            .pageForm()
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
            .background(Theme.canvas)
            .navigationTitle("Biz")
        }
        .onAppear(perform: prefill)
        #if DEBUG
        // SEFERBIZ_AUTOSIGNIN=1 (with the prefill variables) signs in at launch, for screenshots and UI checks.
        .task {
            if ProcessInfo.processInfo.environment["SEFERBIZ_AUTOSIGNIN"] == "1", !password.isEmpty { await signInWithPassword() }
        }
        #endif
    }

    private func prefill() {
        server = session.serverAddress
        #if DEBUG
        email = session.email ?? ""
        let environment = ProcessInfo.processInfo.environment
        if let value = environment["SEFERBIZ_SERVER"] { server = value }
        if let value = environment["SEFERBIZ_EMAIL"] { email = value }
        if let value = environment["SEFERBIZ_PASSWORD"] { password = value }
        #endif
        showServer = server != AppSession.defaultServer
    }

    private func signIn() async {
        guard !isWorking else { return }
        isWorking = true
        error = nil
        defer { isWorking = false }
        do {
            try await session.signIn(server: server) { url in
                try await webAuthenticationSession.authenticate(using: url, callback: .customScheme(DeepLink.scheme), additionalHeaderFields: [:])
            }
        } catch let failure as ASWebAuthenticationSessionError where failure.code == .canceledLogin {
            // The person closed the sheet; nothing to report.
        } catch {
            self.error = error.localizedDescription
        }
    }

    #if DEBUG
    private func signInWithPassword() async {
        guard !isWorking else { return }
        isWorking = true
        error = nil
        defer { isWorking = false }
        do {
            try await session.signInWithPassword(server: server, email: email, password: password, otp: otp)
            password = ""
            otp = ""
        } catch {
            self.error = error.localizedDescription
        }
    }
    #endif
}
