import SwiftUI

struct SignInView: View {
    @Environment(AppSession.self) private var session

    @State private var server = ""
    @State private var email = ""
    @State private var password = ""
    @State private var otp = ""
    @State private var isWorking = false
    @State private var error: String?
    @State private var showServer = false

    private enum Field { case server, email, password, otp }
    @FocusState private var focus: Field?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Email", text: $email)
                        .focused($focus, equals: .email)
                        #if os(iOS)
                        .textContentType(.username)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        #endif
                        .autocorrectionDisabled()
                        .submitLabel(.next)
                        .onSubmit { focus = .password }
                    SecureField("Password", text: $password)
                        .focused($focus, equals: .password)
                        #if os(iOS)
                        .textContentType(.password)
                        #endif
                        .submitLabel(.go)
                        .onSubmit { Task { await signIn() } }
                    TextField("Two-factor code (if you use one)", text: $otp)
                        .focused($focus, equals: .otp)
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        .textContentType(.oneTimeCode)
                        #endif
                        .autocorrectionDisabled()
                }

                Section {
                    DisclosureGroup("Server", isExpanded: $showServer) {
                        TextField("Server address", text: $server)
                            .focused($focus, equals: .server)
                            #if os(iOS)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            #endif
                            .autocorrectionDisabled()
                    }
                } footer: {
                    Text("Signing in saves an API key for this device. Revoke it any time under Settings › API keys on the web.")
                }

                if let error {
                    Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(Theme.danger) }
                        .accessibilityAddTraits(.isStaticText)
                }

                Section {
                    Button {
                        Task { await signIn() }
                    } label: {
                        HStack {
                            Spacer()
                            if isWorking { ProgressView() } else { Text("Sign In").fontWeight(.semibold) }
                            Spacer()
                        }
                    }
                    .disabled(isWorking || email.nilIfBlank == nil || password.isEmpty)
                }
            }
            .formStyle(.grouped)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
            .background(Theme.groupedBackground)
            .navigationTitle("Sefer Biz")
        }
        .onAppear(perform: prefill)
    }

    private func prefill() {
        server = session.serverAddress
        email = session.email ?? ""
        #if DEBUG
        let environment = ProcessInfo.processInfo.environment
        if let value = environment["SEFERBIZ_SERVER"] { server = value }
        if let value = environment["SEFERBIZ_EMAIL"] { email = value }
        if let value = environment["SEFERBIZ_PASSWORD"] { password = value }
        #endif
        showServer = server != AppSession.defaultServer
    }

    private func signIn() async {
        guard !isWorking, email.nilIfBlank != nil, !password.isEmpty else { return }
        isWorking = true
        error = nil
        defer { isWorking = false }
        do {
            try await session.signIn(server: server, email: email, password: password, otp: otp)
            password = ""
            otp = ""
        } catch {
            self.error = error.localizedDescription
        }
    }
}
