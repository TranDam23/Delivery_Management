// Màn hình đăng nhập trên điện thoại.

import { useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, Alert } from "react-native";
import { apiFetch } from "@/lib/api";
import { useAuthStore } from "@/store/auth-store";

/** Phản hồi đăng nhập. */
interface LoginResponse {
  token: string;
  user: { id: string; full_name: string; email: string; roleCode: string };
}

/** Màn hình đăng nhập. */
export default function LoginScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  /** Hàm đăng nhập từ kho phiên. */
  const login = useAuthStore((s) => s.login);

  /** Xử lý bấm đăng nhập. */
  async function handleLogin() {
    setLoading(true);
    try {
      const result = await apiFetch<LoginResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      await login(result.token, result.user);
    } catch (err) {
      Alert.alert("Dang nhap that bai", err instanceof Error ? err.message : "Loi khong xac dinh");
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Dang nhap</Text>
      <TextInput
        style={styles.input}
        placeholder="Email"
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={styles.input}
        placeholder="Mat khau"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      <Pressable style={styles.button} onPress={handleLogin} disabled={loading}>
        <Text style={styles.buttonText}>{loading ? "Dang xu ly..." : "Dang nhap"}</Text>
      </Pressable>
    </View>
  );
}

/** Kiểu hiển thị của màn hình. */
const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", padding: 24, gap: 12 },
  title: { fontSize: 24, fontWeight: "600", marginBottom: 12 },
  input: { borderWidth: 1, borderColor: "#d1d5db", borderRadius: 8, padding: 12 },
  button: { backgroundColor: "#111827", borderRadius: 8, padding: 14, alignItems: "center" },
  buttonText: { color: "#fff", fontWeight: "600" },
});
